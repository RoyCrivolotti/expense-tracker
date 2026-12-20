// @vitest-environment node
/**
 * Who is asking, decided by the hostname, through the real middleware over the real migrations. Session rows are made
 * by the test; every token is made at run time by `createSession`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '../_shared/env'
import { createSession, endSession, hashSessionToken } from '../_shared/auth/sessions'
import { sessionCookieName } from '../_shared/auth/sessionCookie'
import { OTHER, OWNER, createExpenseWorld, type World } from '../_shared/testing/expenseWorld'
import { invokeExpenseApiRoute } from '../_shared/testing/invokeExpenseApiRoute'
import { SESSION_HOST, invokeAsSession, withSessionHost } from '../_shared/testing/invokeAsSession'
import { createD1ExpenseRepository } from '../_shared/adapters/d1ExpenseRepository'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getReference } from './expenses/reference'
import { onRequestGet as getStatus } from './access/status'
import { onRequestPost as postCaptureKey } from './capture-keys/index'

const DAY = 24 * 60 * 60 * 1000
const PERSON_EMAIL = 'person@example.com'

let sqlite: DatabaseSync
let world: World
let env: Env
let person: number

/** Everything the code under test logged, to check it never holds a token, a cookie or an address. */
const logged: string[] = []
/** Every token a test made, and the address of every person. */
const secrets: string[] = [PERSON_EMAIL]

for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
    logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg))).join(' '))
  })
}

beforeEach(() => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = withSessionHost(world.env)
  person = (
    sqlite
      .prepare(
        "INSERT INTO users (email, free_reason, welcomed_at, created_at) VALUES (?, 'gift', '2027-01-01', '2027-01-01') RETURNING id",
      )
      .get(PERSON_EMAIL) as { id: number }
  ).id
})

async function signIn(
  userId = person,
  at = new Date(),
): Promise<string> {
  const { token } = await createSession(env.DB, { userId, provider: 'google', surface: 'web' }, at)
  secrets.push(token)
  return token
}

const asSession = (
  token: string | null,
  options: { host?: string; headers?: Record<string, string>; env?: Env } = {},
) =>
  invokeAsSession(getReference, options.env ?? env, {
    path: '/api/expenses/reference',
    token,
    ...(options.host ? { host: options.host } : {}),
    ...(options.headers ? { headers: options.headers } : {}),
  })

/** A request to the local development host, where Access believes the email header alone. */
const onLocalhost = (
  sessionHosts: string | undefined,
  options: { email: string | false; cookie?: string },
) =>
  invokeExpenseApiRoute({
    handler: getReference,
    repo: createD1ExpenseRepository(world.env),
    env: sessionHosts === undefined ? world.env : { ...world.env, SESSION_HOSTS: sessionHosts },
    url: 'http://localhost/api/expenses/reference',
    email: options.email,
    host: 'as-given',
    ...(options.cookie ? { extraHeaders: { cookie: options.cookie } } : {}),
  })

const sessionStatements = () => world.log.filter((sql) => /\bsessions\b/.test(sql))

describe('which check applies', () => {
  it('a session host never reads the Access headers, even where Access would believe them', async () => {
    expect((await onLocalhost(undefined, { email: OWNER })).status).toBe(200)

    world.clearLog()
    const refused = await onLocalhost('localhost', { email: OWNER })
    expect(refused.status).toBe(401)
    expect(refused.headers.get('WWW-Authenticate')).toBe('Keel-Session')
    expect(world.log).toEqual([])
  })

  it('an Access host never reads the session cookie', async () => {
    const token = await signIn()
    const cookie = `${sessionCookieName('localhost')}=${token}`

    world.clearLog()
    const noHeader = await onLocalhost(SESSION_HOST, { email: false, cookie })
    expect(noHeader.status).toBe(401)
    expect(noHeader.headers.get('WWW-Authenticate')).toBeNull()

    const withHeader = await onLocalhost(SESSION_HOST, { email: OWNER, cookie })
    expect(withHeader.status).toBe(200)
    expect(sessionStatements()).toEqual([])
    expect(world.log.some((sql) => /\bFROM users\b/.test(sql))).toBe(false)
  })

  it('a host that only contains a session host’s name is an Access host', async () => {
    const token = await signIn()

    for (const host of ['keel.example.evil.test', 'evil.keel.example']) {
      world.clearLog()
      const response = await asSession(token, { host })
      expect(response.status, host).toBe(503)
      expect(response.headers.get('WWW-Authenticate'), host).toBeNull()
      expect(sessionStatements(), host).toEqual([])
    }
  })

  it('with SESSION_HOSTS unset, a session is never read anywhere', async () => {
    const token = await signIn()
    const unset = { ...world.env }

    world.clearLog()
    expect((await asSession(token, { env: unset })).status).toBe(503)
    expect(sessionStatements()).toEqual([])
  })
})

describe('routes that exist on one kind of host only', () => {
  it('/api/auth/* is a 404 on an Access host, signed in or not, and reads nothing', async () => {
    for (const path of ['/api/auth/start', '/api/auth/sign-out', '/api/auth/ways', '/api/auth']) {
      for (const email of [OWNER, false] as const) {
        world.clearLog()
        const response = await invokeExpenseApiRoute({
          handler: getReference,
          repo: createD1ExpenseRepository(world.env),
          env: world.env,
          url: `https://expenses.test${path}`,
          method: 'POST',
          email,
        })
        expect(response.status, `${path} ${email}`).toBe(404)
        expect(world.log).toEqual([])
      }
    }
  })

  it('/api/store/* is a 404 on an Access host, the owner included, in any spelling, and reads nothing', async () => {
    for (const path of [
      '/api/store/token',
      '/api/store/apple/transactions',
      '/api/store/apple/notifications',
      '/api/Store/Apple/refresh',
      '/api/store',
    ]) {
      for (const email of [OWNER, false] as const) {
        world.clearLog()
        const response = await invokeExpenseApiRoute({
          handler: getReference,
          repo: createD1ExpenseRepository(world.env),
          env: world.env,
          url: `https://expenses.test${path}`,
          method: 'POST',
          email,
        })
        expect(response.status, `${path} ${email}`).toBe(404)
        expect(world.log).toEqual([])
      }
    }
  })

  it('a store write on a session host leaves the ledger’s revision alone', async () => {
    const token = await signIn()
    const owner = `u${person}`
    const before = world.token(owner)
    const reached = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    for (const path of ['/api/store/token', '/api/Store/apple/transactions', '/api/store/apple/refresh/']) {
      expect((await invokeAsSession(reached, env, { method: 'POST', path, token })).status, path).toBe(204)
    }
    expect(reached).toHaveBeenCalledTimes(3)
    expect(world.token(owner)).toBe(before)
    expect(world.log.filter((sql) => /owner_revision/.test(sql))).toEqual([])
  })

  it('the access-request and admin routes are a 404 on a session host, before any session is read', async () => {
    const token = await signIn()
    for (const path of [
      '/api/access/request',
      '/api/access/grants',
      '/api/access/groups',
      '/api/access/admin/pending',
      '/api/access/admin/users/someone%40example.com/grants',
    ]) {
      world.clearLog()
      const response = await invokeAsSession(getReference, env, { path, token })
      expect(response.status, path).toBe(404)
      expect(world.log).toEqual([])
    }
  })
})

/**
 * The router serves a route whatever the case of the request's path (`/api/Access/request` runs the route of
 * `/api/access/request`), so every rule that compares a path must hold for every spelling of it. Escaped letters are
 * included in case the router ever decodes them.
 */
describe('a path in another case, or with escaped letters', () => {
  const onAccessHost = (
    path: string,
    method: string,
    email: string,
    handler = postCaptureKey,
  ) =>
    invokeExpenseApiRoute({
      handler,
      repo: createD1ExpenseRepository(world.env),
      env: world.env,
      url: `https://expenses.test${path}`,
      method,
      email,
      ...(method === 'POST' ? { body: { label: 'Phone' } } : {}),
    })

  it('on an Access host, every spelling of /api/auth is a 404 that reads nothing', async () => {
    for (const path of ['/api/Auth/start', '/API/AUTH/SIGN-OUT', '/api/%41uth/ways', '/api/%61uth', '/api/AUTH/']) {
      world.clearLog()
      expect((await onAccessHost(path, 'POST', OWNER)).status, path).toBe(404)
      expect(world.log, path).toEqual([])
    }
  })

  it('on a session host, every spelling of the old address’s routes is a 404 that reads nothing', async () => {
    const token = await signIn()
    for (const [method, path] of [
      ['POST', '/api/Access/request'],
      ['GET', '/api/Access/grants'],
      ['GET', '/API/ACCESS/GROUPS'],
      ['GET', '/API/ACCESS/admin/users'],
      ['POST', '/api/access/Admin/approve'],
      ['POST', '/api/%41ccess/request'],
      ['GET', '/api/acce%73s/grants/'],
    ] as const) {
      world.clearLog()
      const response = await invokeAsSession(getReference, env, { method, path, token })
      expect(response.status, path).toBe(404)
      expect(world.log, path).toEqual([])
    }
    const status = await invokeAsSession(getStatus, env, { path: '/api/Access/Status', token })
    expect(status.status).toBe(200)
  })

  it('on an Access host, every spelling of the admin prefix is checked as the owner’s before anything is read', async () => {
    for (const path of ['/api/Access/admin/pending', '/API/ACCESS/ADMIN/users', '/api/access/%61dmin/pending']) {
      world.clearLog()
      expect((await onAccessHost(path, 'GET', OTHER)).status, path).toBe(403)
      expect(world.log, path).toEqual([])
    }
  })

  it('on an Access host, a spelling of the status route answers someone nobody has approved', async () => {
    const response = await onAccessHost('/api/Access/Status', 'GET', 'stranger@example.com', getStatus)
    expect(await response.json()).toEqual({ status: 'none', email: 'stranger@example.com' })
  })

  it('a write that leaves the ledger alone keeps the revision in any spelling', async () => {
    const before = world.token()
    for (const path of ['/api/capture-keys', '/api/Capture-Keys', '/API/%43APTURE-KEYS']) {
      expect((await onAccessHost(path, 'POST', OWNER)).status, path).toBe(201)
    }
    expect(world.token()).toBe(before)
  })
})

describe('the session', () => {
  it('no cookie, or one that is not a token, is the marked 401 with no database statement', async () => {
    for (const token of [null, 'short', `${'a'.repeat(42)}!`, 'a'.repeat(44)]) {
      world.clearLog()
      const response = await asSession(token)
      expect(response.status, String(token)).toBe(401)
      expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session')
      expect(world.log).toEqual([])
    }
  })

  it('a token nobody issued is the marked 401 after one read', async () => {
    const token = await signIn()
    sqlite.prepare('DELETE FROM sessions').run()

    world.clearLog()
    const response = await asSession(token)
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session')
    expect(world.log).toHaveLength(1)
  })

  it('a session unused for 62 days, or a year old, is Keel-Session', async () => {
    const idle = await signIn(person, new Date(Date.now() - 62 * DAY))
    const old = await signIn(person, new Date(Date.now() - 366 * DAY))
    sqlite
      .prepare('UPDATE sessions SET idle_expires_at = ? WHERE token_hash = ?')
      .run(new Date(Date.now() + DAY).toISOString(), await hashSessionToken(old))

    for (const token of [idle, old]) {
      const response = await asSession(token)
      expect(response.status).toBe(401)
      expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session')
    }
  })

  it('a computer’s session unused for a week is Keel-Session, and not the answer that drops the saved copy', async () => {
    const at = new Date(Date.now() - 8 * DAY)
    const { token } = await createSession(env.DB, { userId: person, provider: 'google', surface: 'computer' }, at)
    secrets.push(token)

    const response = await asSession(token)
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session')
  })

  it('a session ended on purpose, or whose person is gone, is Keel-Session-Ended', async () => {
    const ended = await signIn()
    await endSession(env.DB, await hashSessionToken(ended), 'everywhere').run()
    const orphan = await signIn()
    sqlite.prepare('UPDATE sessions SET user_id = NULL WHERE token_hash = ?').run(await hashSessionToken(orphan))

    // The one word of why, for the sign-in screen's line; a session let go with no word recorded has none.
    const bodies = [
      [ended, { error: 'Signed out', code: 'everywhere' }],
      [orphan, { error: 'Signed out' }],
    ] as const
    for (const [token, body] of bodies) {
      const response = await asSession(token)
      expect(response.status).toBe(401)
      expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
      expect(await response.json()).toEqual(body)
    }
  })

  it('a live session reaches the route as its person, moving last_seen_at once a day', async () => {
    const token = await signIn(person, new Date(Date.now() - 2 * DAY))

    world.clearLog()
    expect((await asSession(token)).status).toBe(200)
    expect((await asSession(token)).status).toBe(200)
    expect(sessionStatements().filter((sql) => sql.startsWith('UPDATE'))).toHaveLength(1)
    const status = await invokeAsSession(getStatus, env, { path: '/api/access/status', token })
    expect(await status.json()).toMatchObject({ account: `u${person}` })
  })

  it('a session host refuses Access headers as a way past a missing cookie', async () => {
    const response = await asSession(null, { headers: { 'Cf-Access-Authenticated-User-Email': OWNER } })
    expect(response.status).toBe(401)
  })
})

describe('the log', () => {
  it('holds no token, cookie or address from any test above', () => {
    expect(secrets.length).toBeGreaterThan(5)
    const text = logged.join('\n')
    for (const secret of secrets) expect(text).not.toContain(secret)
    expect(text).not.toMatch(/keel_session|cookie/i)
  })
})
