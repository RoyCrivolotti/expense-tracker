// @vitest-environment node
/**
 * The test sign-in, through the real middleware over the real migrations. What matters is where it does not exist: on
 * any host that is not local development, whatever is set and whatever the request claims, and on a local one without
 * the variable. Everywhere else it answers as a redeem does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { requireProof } from '#functions/_shared/auth/proof.ts'
import { createSession, hashSessionToken } from '#functions/_shared/auth/sessions.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postDev } from './dev'
import { onRequestGet as getWays } from './ways'
import { onRequestGet as getStatus } from '../access/status'

const ROOT = join(import.meta.dirname, '../../..')
const EMAIL = 'test.person@example.com'
const CARRIED = 'owner@example.com'
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')

let sqlite: DatabaseSync
let world: World
let env: Env
let logged: string[]

beforeEach(() => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = { ...world.env, SESSION_HOSTS: 'localhost', AUTH_DEV_SIGN_IN: '1' }
  logged = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})
afterEach(() => vi.restoreAllMocks())

type Handler = Parameters<typeof invokeExpenseApiRoute>[0]['handler']

/** A request to exactly `url`, with nothing moved to localhost. */
function ask(
  handler: Handler,
  url: string,
  options: { e?: Env; method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  const e = options.e ?? env
  return invokeExpenseApiRoute({
    handler,
    repo: createD1ExpenseRepository(e),
    env: e,
    url,
    method: options.method ?? 'GET',
    email: false,
    host: 'as-given',
    extraHeaders: { 'sec-fetch-site': 'same-origin', ...options.headers },
    ...(options.body === undefined ? {} : { body: options.body }),
  })
}

/** `env` with one setting absent rather than blank. */
function without(name: keyof Env): Env {
  const e = { ...env }
  delete e[name]
  return e
}

const signIn = (
  origin: string,
  options: { e?: Env; body?: unknown; headers?: Record<string, string> } = {},
) => ask(postDev, `${origin}/api/auth/dev`, { method: 'POST', body: { email: EMAIL }, ...options })

const rows = (sql: string) => sqlite.prepare(sql).all() as Array<Record<string, unknown>>
const people = () => rows('SELECT * FROM users WHERE legacy_owner IS NULL')
const written = () => ({
  sessions: rows('SELECT * FROM sessions'),
  identities: rows('SELECT * FROM user_identities'),
  users: rows('SELECT * FROM users'),
})

/** The session cookie a sign-in set, as a browser would send it back. */
function cookieOf(response: Response): string {
  const set = response.headers.getSetCookie().find((cookie) => cookie.startsWith('keel_session=')) ?? ''
  return set.split(';', 1)[0] as string
}

async function expectNotThere(response: Response): Promise<void> {
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: 'Not found' })
  expect(response.headers.getSetCookie()).toEqual([])
}

describe('the test sign-in does not exist', () => {
  // Each is a session host, with the variable set: only the host itself is left to refuse it.
  const DEPLOYED = [
    'https://keel.example',
    'https://keel.example:8788',
    'http://keel.example',
    'https://project.pages.dev',
    'https://localhost.evil.test',
    'https://evil-localhost',
    'https://localhost.example',
    'https://127.0.0.1.evil.test',
    'http://127.0.0.2',
    'http://0.0.0.0',
    'http://192.168.1.20:8788',
    'http://[::2]',
    'http://[2001:db8::1]',
    'http://[::ffff:127.0.0.1]',
  ]
  it.each(DEPLOYED)('on %s, with the variable set', async (origin) => {
    const before = written()
    const e = { ...env, SESSION_HOSTS: ['localhost', new URL(origin).hostname].join(',') }

    await expectNotThere(await signIn(origin, { e }))
    await expectNotThere(await signIn(origin, { e, body: { email: EMAIL, proof: true } }))
    expect(written()).toEqual(before)
  })

  it('on a name with a trailing dot, which no setting can list', async () => {
    for (const origin of ['http://localhost.', 'http://LOCALHOST.:8788', 'https://keel.example.']) {
      await expectNotThere(await signIn(origin, { e: { ...env, SESSION_HOSTS: 'localhost,localhost.,keel.example.' } }))
      // The route itself, asked without the middleware's own check in front of it.
      await expect(callRoute(origin), origin).rejects.toMatchObject({ status: 404, message: 'Not found' })
    }
  })

  it('when the request only says it is local: in its Host, its forwarding headers, its origin or its body', async () => {
    const e = { ...env, SESSION_HOSTS: 'localhost,keel.example' }
    for (const headers of [
      { host: 'localhost' },
      { host: 'localhost:8788' },
      { host: '127.0.0.1' },
      { 'x-forwarded-host': 'localhost', forwarded: 'host=localhost', 'x-original-host': 'localhost' },
      { origin: 'http://localhost', referer: 'http://localhost:8788/' },
      { 'cf-connecting-ip': '127.0.0.1' },
    ] as Array<Record<string, string>>) {
      await expectNotThere(await signIn('https://keel.example', { e, headers }))
    }
    await expectNotThere(
      await ask(postDev, 'https://keel.example/api/auth/dev?host=localhost#localhost', {
        method: 'POST',
        e,
        body: { email: EMAIL, host: 'localhost' },
      }),
    )
    expect(written().sessions).toEqual([])
  })

  it('on a local host without the variable, or with it set to anything but 1', async () => {
    const before = written()
    for (const e of [
      without('AUTH_DEV_SIGN_IN'),
      ...['', '0', 'true', 'yes', ' 1', '11'].map((value) => ({ ...env, AUTH_DEV_SIGN_IN: value })),
    ]) {
      await expectNotThere(await signIn('http://localhost:8788', { e }))
      await expectNotThere(await signIn('http://localhost:8788', { e, body: { email: EMAIL, proof: true } }))
    }
    expect(written()).toEqual(before)
  })

  it('on a local host that is not a session host', async () => {
    for (const e of [
      without('SESSION_HOSTS'),
      { ...env, SESSION_HOSTS: '' },
      { ...env, SESSION_HOSTS: 'keel.example' },
    ]) {
      await expectNotThere(await signIn('http://localhost:8788', { e }))
    }
  })

  it('and is refused before its body is read', async () => {
    const e = { ...env, SESSION_HOSTS: 'keel.example' }
    await expectNotThere(await signIn('https://keel.example', { e, body: { nonsense: true } }))
  })

  it('as one of the ways to sign in, anywhere it would be a 404', async () => {
    const ways = async (
      origin: string,
      e: Env,
    ) => (await ask(getWays, `${origin}/api/auth/ways`, { e })).json<{ test: boolean }>()

    expect(await ways('http://localhost:8788', env)).toMatchObject({ test: true })
    expect(await ways('http://localhost:8788', { ...env, AUTH_DEV_SIGN_IN: '0' })).toMatchObject({ test: false })
    expect(await ways('https://keel.example', { ...env, SESSION_HOSTS: 'keel.example' })).toMatchObject({ test: false })
  })

  it('in anything that is deployed: no file but the local start of the stack sets the variable', () => {
    const named = ['.github', 'scripts', 'functions', 'workers', 'src', 'config']
      .flatMap((dir) => filesUnder(join(ROOT, dir)))
      .concat(
        readdirSync(ROOT)
          .filter((name) => /^\.env|\.(json|toml|ts)$/.test(name))
          .map((name) => join(ROOT, name)),
      )
      .filter((file) => !file.endsWith('.test.ts') && readFileSync(file, 'utf8').includes('AUTH_DEV_SIGN_IN'))
      .map((file) => file.slice(ROOT.length + 1))

    expect(named.sort()).toEqual([
      'functions/_shared/auth/devSignIn.ts',
      'functions/_shared/env.ts',
      'scripts/dev-local.mjs',
    ])
  })
})

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name === '.wrangler') return []
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

/** The route on its own, with no middleware in front of it. */
async function callRoute(origin: string): Promise<Response> {
  const request = new Request(`${origin}/api/auth/dev`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL }),
  })
  return postDev({ request, env, data: {} } as unknown as Parameters<typeof postDev>[0])
}

describe('the test sign-in on a local development host', () => {
  it.each([
    'http://localhost:8788',
    'http://LocalHost:8788',
    'http://localhost',
    'http://127.0.0.1:8788',
    'http://[::1]:8788',
  ])('signs a test person in on %s and the cookie reads their status', async (origin) => {
    const e = { ...env, SESSION_HOSTS: 'localhost,127.0.0.1,[::1]' }
    const response = await signIn(origin, { e })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, account: `u${String(people()[0]?.id)}`, isNew: true })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^keel_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=34560000$/),
    ])

    const status = await ask(getStatus, `${origin}/api/access/status`, { e, headers: { cookie: cookieOf(response) } })
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({
      status: 'allowed',
      via: 'session',
      account: `u${String(people()[0]?.id)}`,
      email: EMAIL,
      isNew: true,
      signIns: [{ provider: 'test', email: EMAIL, first: true }],
    })
  })

  it('signs the same address in as the same person, whatever its case and spaces, and another as another', async () => {
    for (const email of [EMAIL, ' Test.Person@Example.com ', 'someone.else@example.com']) {
      expect((await signIn('http://localhost:8788', { body: { email } })).status).toBe(200)
    }

    expect(people().map((person) => person.email)).toEqual([EMAIL, 'someone.else@example.com'])
    expect(rows('SELECT * FROM sessions')).toHaveLength(3)
  })

  it('makes a computer’s session when asked, and a phone’s when not', async () => {
    const idleDays = async (body: unknown) => {
      const headers = { cookie: cookieOf(await signIn('http://localhost:8788', { body })) }
      const status = await ask(getStatus, 'http://localhost:8788/api/access/status', { headers })
      return (await status.json<{ idleDays: number }>()).idleDays
    }

    expect(await idleDays({ email: EMAIL, surface: 'computer' })).toBe(7)
    expect(await idleDays({ email: EMAIL })).toBe(60)
  })

  it('never opens a carried-over ledger by its address: that person gets a ledger of their own', async () => {
    // Migration 0049 gives the placeholder owner of migration 0003 a carried-over row.
    expect(rows('SELECT legacy_owner FROM users')).toContainEqual({ legacy_owner: CARRIED })
    const response = await signIn('http://localhost:8788', { body: { email: CARRIED } })

    const status = await ask(getStatus, 'http://localhost:8788/api/access/status', {
      headers: { cookie: cookieOf(response) },
    })
    expect((await status.json<{ account: string }>()).account).toMatch(/^u\d+$/)
    expect(
      rows(`SELECT i.* FROM user_identities i JOIN users u ON u.id = i.user_id WHERE u.legacy_owner IS NOT NULL`),
    ).toEqual([])
  })

  it('leaves the device mark a redeem leaves, when the counter has a key to make it with', async () => {
    const response = await signIn('http://localhost:8788', { e: { ...env, SIGN_IN_RATE_KEY: RATE_KEY } })

    expect(response.headers.getSetCookie().map((cookie) => cookie.split('=', 1)[0])).toEqual([
      'keel_session',
      'keel_seen',
    ])
  })

  it('refuses a body that is not one address, and writes nothing', async () => {
    const before = written()
    for (const body of [
      {},
      [],
      'text',
      { email: 7 },
      { email: '' },
      { email: 'no-at-sign' },
      { email: 'two@at@example.com' },
      { email: 'a b@example.com' },
      { email: `${'a'.repeat(250)}@example.com` },
      { email: EMAIL, admin: true },
      { email: EMAIL, proof: 'true' },
      { email: EMAIL, proof: 1 },
      { email: EMAIL, surface: 'desktop' },
      { email: EMAIL, surface: null },
      { email: EMAIL, proof: true, session: 'x' },
      { email: EMAIL, proof: true, provider: 'google' },
    ]) {
      expect((await signIn('http://localhost:8788', { body })).status, JSON.stringify(body)).toBe(400)
    }
    expect(written()).toEqual(before)
  })

  it('refuses a page on another site, as every write does', async () => {
    const response = await signIn('http://localhost:8788', { headers: { 'sec-fetch-site': 'cross-site' } })

    expect(response.status).toBe(403)
    expect(written().sessions).toEqual([])
  })

  it('is not a GET: a link signs nobody in', async () => {
    const response = await ask(postDev, 'http://localhost:8788/api/auth/dev', {})

    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session')
  })

  it('logs the person’s number and never their address, the session or the cookie', async () => {
    const response = await signIn('http://localhost:8788', { e: { ...env, SIGN_IN_RATE_KEY: RATE_KEY } })
    const secrets = [
      EMAIL,
      RATE_KEY,
      ...response.headers.getSetCookie().map((c) => c.split(';', 1)[0]?.split('=')[1] as string),
    ]

    expect(logged.join('\n')).toContain('sign-in-dev')
    for (const secret of secrets) expect(logged.join('\n')).not.toContain(secret)
  })
})

describe('a proof from the test sign-in', () => {
  const LOCAL = 'http://localhost:8788'
  const withProof = (
    email = EMAIL,
    headers: Record<string, string> = {},
  ) => signIn(LOCAL, { body: { email, proof: true }, headers })
  const proofs = () =>
    rows('SELECT token_hash, provider, proved_provider, proved_subject FROM sessions WHERE proved_at IS NOT NULL')
  const tokenOf = (response: Response) => cookieOf(response).replace('keel_session=', '')

  /** A person whose first sign-in is a real provider's, with a live session of theirs. */
  async function realPerson(
    provider: 'google' | 'apple',
    email: string,
  ): Promise<{ userId: number; token: string }> {
    const at = '2027-01-01T00:00:00.000Z'
    const userId = Number(
      sqlite.prepare('INSERT INTO users (email, created_at) VALUES (?, ?) RETURNING id').get(email, at)?.id,
    )
    addSignIn(userId, provider, `${provider}-person`, true)
    const { token } = await createSession(env.DB, { userId, provider, surface: 'web' })
    return { userId, token }
  }

  function addSignIn(
    userId: number,
    provider: string,
    subject: string,
    first: boolean,
  ): void {
    sqlite
      .prepare(
        `INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, '2027-01-01', '2027-01-01')`,
      )
      .run(provider, subject, userId, crypto.randomUUID(), first ? 1 : 0)
  }

  it('is on the session it makes when asked, and not otherwise', async () => {
    await signIn(LOCAL)
    await signIn(LOCAL, { body: { email: EMAIL, proof: false } })
    expect(proofs()).toEqual([])

    const response = await withProof()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, account: `u${String(people()[0]?.id)}`, isNew: true })
    const hash = await hashSessionToken(tokenOf(response))
    expect(proofs()).toEqual([{ token_hash: hash, provider: 'test', proved_provider: 'test', proved_subject: EMAIL }])
    await expect(requireProof(env.DB, hash)).resolves.toBeUndefined()
  })

  it('is never on a session already there: the test person’s own, or a real person’s whose cookie is sent along', async () => {
    const before = await signIn(LOCAL)
    const google = await realPerson('google', 'ana@example.com')
    const apple = await realPerson('apple', 'ben@example.com')
    for (const cookie of [cookieOf(before), `keel_session=${google.token}`, `keel_session=${apple.token}`]) {
      const made = await withProof(EMAIL, { cookie })
      expect(proofs().map((row) => row.token_hash)).toContain(await hashSessionToken(tokenOf(made)))
    }
    expect(proofs()).toHaveLength(3)
    expect(proofs().every((row) => row.provider === 'test')).toBe(true)
    for (const token of [tokenOf(before), google.token, apple.token]) {
      await expect(requireProof(env.DB, await hashSessionToken(token))).rejects.toMatchObject({
        code: 'proof_required',
      })
    }
  })

  it('is not a real person’s for naming their address: it starts a test person of its own', async () => {
    const google = await realPerson('google', 'ana@example.com')
    await withProof('ana@example.com')
    const [proved] = rows('SELECT user_id FROM sessions WHERE proved_at IS NOT NULL')
    expect(proved?.user_id).not.toBe(google.userId)
  })

  it('is refused, with no session, where the test sign-in was added to someone who signs in with Google or Apple', async () => {
    for (const provider of ['google', 'apple'] as const) {
      const email = `${provider}.person@example.com`
      const { userId } = await realPerson(provider, email)
      addSignIn(userId, 'test', email, false)
      const before = written()

      const response = await withProof(email)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'not_first_sign_in' })
      expect(response.headers.getSetCookie()).toEqual([])
      expect(written().sessions).toEqual(before.sessions)
    }
    expect(proofs()).toEqual([])
  })
})
