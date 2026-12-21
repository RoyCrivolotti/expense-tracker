// @vitest-environment node
/**
 * Somebody who has signed in and not started a ledger, through the real middleware over the real migrations: what is
 * closed to them, and the one route that opens it. The routes are found from the files, so one that is added later is
 * asked too. Everyone is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { isPublicRoute } from '#functions/_shared/auth/publicRoutes.ts'
import { createSession } from '#functions/_shared/auth/sessions.ts'
import { OWNER, createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { TERMS_VERSION } from '#src/domain/terms.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestGet as getReference } from '../expenses/reference'
import { onRequestPost as signOut } from './sign-out'
import { onRequestPost as start } from './welcome'

type Handler = PagesFunction<Env, string, ExpensesData>

const START = '/api/auth/welcome'
const EMAIL = 'new.person@example.com'
const NOW = new Date('2027-03-01T10:00:00.000Z')
const LATER = new Date('2027-03-02T11:00:00.000Z')

let sqlite: DatabaseSync
let world: World
let env: Env
let logged: string[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = withSessionHost(world.env)
  logged = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Somebody who has just signed in for the first time. */
function newcomer(
  free: string | null = null,
  email = EMAIL,
): number {
  return (
    sqlite
      .prepare('INSERT INTO users (email, free_reason, created_at) VALUES (?, ?, ?) RETURNING id')
      .get(email, free, NOW.toISOString()) as { id: number }
  ).id
}

/** A ledger kept from the old address. Its row says nothing of when it was started, as one written by hand would. */
function carriedOver(): number {
  return (
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES ('carried@example.com', 'carried@example.com', 'founding', '2026-01-01') RETURNING id",
      )
      .get() as { id: number }
  ).id
}

const signIn = async (userId: number) =>
  (await createSession(env.DB, { userId, provider: 'apple', surface: 'web' })).token

const ask = (
  token: string | null,
  handler: Handler,
  path: string,
  method = 'GET',
  rest: { body?: unknown; headers?: Record<string, string>; params?: Record<string, string> } = {},
) =>
  invokeAsSession(handler, env, {
    token,
    path,
    method,
    ...rest,
    headers: { 'sec-fetch-site': 'same-origin', ...rest.headers },
  })

const press = (
  token: string | null,
  rest: { body?: unknown; headers?: Record<string, string> } = {},
) => ask(token, start, START, 'POST', { body: {}, ...rest })

const person = (id: number) =>
  sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined

/** Every row of every table but what a session keeps of its own use. */
function everything(): Record<string, unknown[]> {
  const tables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'sessions'")
    .all() as { name: string }[]
  return Object.fromEntries(tables.map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]))
}

describe('before a ledger is started', () => {
  const modules = import.meta.glob<Record<string, unknown>>(['../**/*.ts', '!../**/*.test.ts', '!../_middleware.ts'], {
    eager: true,
  })
  const routes = Object.entries(modules).flatMap(([file, exports]) =>
    ['Get', 'Post', 'Put', 'Patch', 'Delete'].flatMap((name) => {
      const handler = exports[`onRequest${name}`]
      const from = new URL(file, 'http://x/functions/api/auth/').pathname.replace('/functions', '')
      const path = from.replace(/(\/index)?\.ts$/, '').replace(/\[\w+\]/g, '1')
      return typeof handler === 'function' ? [{ path, method: name.toUpperCase(), handler: handler as Handler }] : []
    }),
  )
  const SCREEN = ['GET /api/access/status', 'POST /api/auth/sign-out', `POST ${START}`]
  // Roy's decision of 2026-12-20: somebody who never started may still delete their account, with a fresh proof.
  const DELETING = [
    'GET /api/account',
    'DELETE /api/account',
    'POST /api/account/sign-ins/start',
    'POST /api/account/sign-ins/finish',
  ]
  const OPEN = [...SCREEN, ...DELETING]
  const onSessionHost = routes.filter(
    ({ path, method }) =>
      !isPublicRoute(method, path) && (!path.startsWith('/api/access/') || path === '/api/access/status'),
  )

  it.each([
    ['not entitled', null],
    ['free', 'gift'],
  ])(
    'every route but those of the screen and of deleting the account is closed to somebody %s, and writes nothing',
    async (_, free) => {
      const token = await signIn(newcomer(free))
      const before = everything()
      const answers: Record<string, string> = {}
      for (const { path, method, handler } of onSessionHost) {
        if (OPEN.includes(`${method} ${path}`)) continue
        const response = await ask(token, handler, path, method, { params: { id: '1' } })
        answers[`${method} ${path}`] = `${response.status} ${(await response.json<{ code?: string }>()).code}`
      }
      expect(Object.keys(answers).length).toBeGreaterThan(60)
      // Every open route is a file, and was walked past only for being open.
      expect(
        onSessionHost.map(({ method, path }) => `${method} ${path}`).filter((route) => OPEN.includes(route)),
      ).toEqual(expect.arrayContaining(OPEN))
      expect(Object.keys(answers)).toEqual(
        expect.arrayContaining([
          'GET /api/expenses/reference',
          'POST /api/expenses/transactions',
          'POST /api/auth/sign-out-everywhere',
          'POST /api/store/apple/transactions',
        ]),
      )
      expect(Object.entries(answers).filter(([, answer]) => answer !== '409 ledger_not_started')).toEqual([])
      expect(everything()).toEqual(before)
    },
  )

  it('so is a route that has no file yet, however it is spelled', async () => {
    const token = await signIn(newcomer('gift'))
    const reached = vi.fn(() => new Response(null, { status: 204 }))
    for (const [method, path] of [
      ['POST', '/api/account'],
      ['PUT', '/api/account'],
      ['GET', '/api/account/sign-ins'],
      ['DELETE', '/api/account/sign-ins/start'],
      ['GET', '/api/account/sign-ins/finish'],
      ['POST', '/api/account/sign-ins/link'],
      ['GET', '/API/Expenses/reference'],
      ['GET', '/api/%65xpenses/reference'],
      ['GET', '/api/expenses/reference/'],
      ['GET', START],
      ['POST', '/api/access/status'],
      ['POST', `${START}/more`],
      ['HEAD', '/api/expenses/reference'],
    ] as const) {
      expect((await ask(token, reached, path, method)).status, `${method} ${path}`).toBe(409)
    }
    expect(reached).not.toHaveBeenCalled()
    expect((await ask(token, reached, '/api/Auth/Welcome/', 'POST')).status).toBe(204)
  })

  it('opens exactly the routes of the screen and of deleting the account', async () => {
    const token = await signIn(newcomer())
    const reached = vi.fn(() => new Response(null, { status: 204 }))
    for (const open of OPEN) {
      const [method, path] = open.split(' ') as [string, string]
      expect((await ask(token, reached, path, method)).status, open).toBe(204)
    }
    expect(reached).toHaveBeenCalledTimes(7)
  })

  it('the status says so, and signing out leaves the person and nothing else', async () => {
    const id = newcomer()
    const token = await signIn(id)
    const before = everything()
    const status = await ask(token, getStatus, '/api/access/status')
    expect(await status.json()).toMatchObject({ account: `u${id}`, isNew: true })

    expect((await ask(token, signOut, '/api/auth/sign-out', 'POST', { body: {} })).status).toBe(200)
    expect(everything()).toEqual(before)
    expect((await ask(token, getStatus, '/api/access/status')).headers.get('WWW-Authenticate')).toBe(
      'Keel-Session-Ended',
    )
  })

  it('never applies to a ledger carried over from the old address, whatever its row says of when it was started', async () => {
    const token = await signIn(carriedOver())
    expect((await ask(token, getReference, '/api/expenses/reference')).status).toBe(200)
    expect(await (await ask(token, getStatus, '/api/access/status')).json()).toMatchObject({ isNew: false })
  })
})

describe('POST /api/auth/welcome', () => {
  it('writes when, which version of the terms, and when the free month began, and not one thing more', async () => {
    const id = newcomer()
    const other = newcomer(null, 'somebody.else@example.com')
    const token = await signIn(id)
    const before = everything()

    const response = await press(token)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    const keyCheck = (sqlite.prepare('SELECT check_value FROM free_month_key').get() as { check_value: string })
      .check_value
    expect(keyCheck).toMatch(/^[0-9a-f]{64}$/)
    const started = {
      welcomed_at: NOW.toISOString(),
      terms_version: TERMS_VERSION,
      free_month_began_at: NOW.toISOString(),
    }
    expect(everything()).toEqual({
      ...before,
      users: before.users?.map((row) => ((row as { id: number }).id === id ? { ...(row as object), ...started } : row)),
      // The first start records the key the free month's notes are kept under.
      free_month_key: [{ check_value: keyCheck, recorded_at: NOW.toISOString() }],
    })
    expect(person(other)).toMatchObject({ welcomed_at: null, terms_version: null, free_month_began_at: null })
  })

  it('opens the ledger, empty, in its free month', async () => {
    const token = await signIn(newcomer())
    expect((await press(token)).status).toBe(200)
    expect(await (await ask(token, getStatus, '/api/access/status')).json()).toMatchObject({
      isNew: false,
      entitlement: { state: 'free_month', entitled: true, until: '2027-04-01T10:00:00.000Z' },
    })
    const reference = await ask(token, getReference, '/api/expenses/reference')
    expect(reference.status).toBe(200)
    expect(await reference.json()).toMatchObject({ reference: { categories: [], accounts: [] }, rowCount: 0 })
  })

  it('pressed again, later and from another session, answers the same and keeps the first date and version', async () => {
    const id = newcomer()
    await press(await signIn(id))
    sqlite.prepare("UPDATE users SET terms_version = 'the first' WHERE id = ?").run(id)
    vi.setSystemTime(LATER)
    const again = await press(await signIn(id))
    expect([again.status, await again.json()]).toEqual([200, { ok: true }])
    expect(person(id)).toMatchObject({ welcomed_at: NOW.toISOString(), terms_version: 'the first' })
  })

  it('pressed in two tabs at once starts one ledger, and both are told it worked', async () => {
    const id = newcomer()
    const token = await signIn(id)
    const both = await Promise.all([press(token), press(token)])
    expect(both.map((response) => response.status)).toEqual([200, 200])
    expect(logged.filter((line) => line.includes('ledger-started'))).toHaveLength(1)
    expect(person(id)).toMatchObject({ welcomed_at: NOW.toISOString() })
  })

  it('the one that writes second does not move the date, when both were let in before either wrote', async () => {
    const id = newcomer()
    const token = await signIn(id)
    // The other tab's write lands after this request was let in, and just before its own.
    world.intercept((sql) => {
      if (!/^UPDATE users SET welcomed_at/.test(sql)) return
      sqlite.prepare("UPDATE users SET welcomed_at = 'first', terms_version = 'first' WHERE id = ?").run(id)
    })
    expect((await press(token)).status).toBe(200)
    expect(person(id)).toMatchObject({ welcomed_at: 'first', terms_version: 'first' })
  })

  it('tells somebody who was removed meanwhile that their session is over, and makes nobody', async () => {
    const id = newcomer()
    const token = await signIn(id)
    world.intercept((sql) => {
      if (!/^UPDATE users SET welcomed_at/.test(sql)) return
      sqlite.prepare("UPDATE sessions SET user_id = NULL, ended_at = 'x' WHERE user_id = ?").run(id)
      sqlite.prepare('DELETE FROM users WHERE id = ?').run(id)
    })
    const response = await press(token)
    expect([response.status, response.headers.get('WWW-Authenticate')]).toEqual([401, 'Keel-Session-Ended'])
    expect(person(id)).toBeUndefined()
  })

  it('never touches a ledger carried over from the old address', async () => {
    const id = carriedOver()
    const before = everything()
    expect((await press(await signIn(id))).status).toBe(200)
    expect(everything()).toEqual(before)
  })

  it('takes nothing from the page: not a version of the terms, not a date, not whose', async () => {
    const id = newcomer()
    const token = await signIn(id)
    for (const body of [{ terms: '2020-01-01' }, { account: 'u1' }, [], 'yes']) {
      expect((await press(token, { body })).status, JSON.stringify(body)).toBe(400)
    }
    expect(person(id)).toMatchObject({ welcomed_at: null })
    expect((await ask(token, start, START, 'POST')).status).toBe(200)
  })

  it('is refused to a page on another site, and to a browser with no live session', async () => {
    const id = newcomer()
    const token = await signIn(id)
    expect((await press(token, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await press(null)).headers.get('WWW-Authenticate')).toBe('Keel-Session')
    sqlite.exec("UPDATE sessions SET idle_expires_at = '2000-01-01T00:00:00.000Z'")
    expect((await press(token)).headers.get('WWW-Authenticate')).toBe('Keel-Session')
    expect(person(id)).toMatchObject({ welcomed_at: null })
  })

  it('logs the person’s number and the version, and never their address or the session', async () => {
    const id = newcomer()
    const token = await signIn(id)
    await press(token)
    const log = logged.join('\n')
    expect(log).toContain(JSON.stringify({ event: 'ledger-started', user: id, terms: TERMS_VERSION }))
    for (const secret of [EMAIL, token]) expect(log).not.toContain(secret)
  })
})

describe('at the old address', () => {
  it('there is no such route, signed in or not, and nothing is read', async () => {
    for (const email of [OWNER, false] as const) {
      world.clearLog()
      const response = await invokeExpenseApiRoute({
        handler: start,
        repo: createD1ExpenseRepository(world.env),
        env: world.env,
        url: `https://expenses.test${START}`,
        method: 'POST',
        email,
      })
      expect(response.status).toBe(404)
      expect(world.log).toEqual([])
    }
  })

  it('nobody is asked whether they have started a ledger, even one with a row that says they have not', async () => {
    sqlite.prepare('INSERT INTO users (email, created_at) VALUES (?, ?)').run(OWNER, NOW.toISOString())
    world.clearLog()
    const response = await invokeExpenseApiRoute({
      handler: getReference,
      repo: createD1ExpenseRepository(env),
      env,
      url: 'https://expenses.test/api/expenses/reference',
      email: OWNER,
    })
    expect(response.status).toBe(200)
    expect(world.log.some((sql) => /\busers\b/.test(sql.replaceAll('allowed_users', '')))).toBe(false)
  })
})
