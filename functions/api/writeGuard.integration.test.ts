// @vitest-environment node
/**
 * The write guard over every route under functions/api, found from the files, through the real middleware. On a
 * session host a person who is not entitled is refused every write that is not on the allowed list, and nothing else;
 * a free person is refused nothing; a failed read refuses. On an Access host the entitlement is never asked.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env, ExpensesData } from '../_shared/env'
import { createSession } from '../_shared/auth/sessions'
import type * as EntitlementModule from '../_shared/entitlement/entitlement'
import { getEntitlement } from '../_shared/entitlement/entitlement'
import { isAllowedWrite } from '../_shared/entitlement/allowedWrites'
import { isPublicRoute } from '../_shared/auth/publicRoutes'
import { OWNER, createExpenseWorld, type World } from '../_shared/testing/expenseWorld'
import { invokeExpenseApiRoute } from '../_shared/testing/invokeExpenseApiRoute'
import { invokeAsSession, withSessionHost } from '../_shared/testing/invokeAsSession'
import { createD1ExpenseRepository } from '../_shared/adapters/d1ExpenseRepository'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postAccount } from './expenses/accounts/index'
import { onRequestPost as postCategory } from './expenses/categories/index'
import { onRequestPost as postTransaction } from './expenses/transactions/index'

vi.mock('../_shared/entitlement/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof EntitlementModule>()
  return { ...actual, getEntitlement: vi.fn(actual.getEntitlement) }
})

type Handler = PagesFunction<Env, string, ExpensesData>

const modules = import.meta.glob<Record<string, unknown>>(['./**/*.ts', '!./**/*.test.ts', '!./_middleware.ts'], {
  eager: true,
})

const METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Head', 'Options'] as const
const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

interface Route {
  key: string
  file: string
  path: string
  method: string
  handler: Handler
}

function pathOf(
  file: string,
  id: string,
): string {
  return (
    '/api' +
    file
      .replace(/^\./, '')
      .replace(/\.ts$/, '')
      .replace(/\[(\w+)\]/g, (_m, name: string) => (name === 'email' ? 'someone%40example.com' : id))
      .replace(/\/index$/, '')
  )
}

const paramsOf = (
  file: string,
  id: string,
) =>
  Object.fromEntries(
    [...file.matchAll(/\[(\w+)\]/g)].map((m) => [m[1] as string, m[1] === 'email' ? 'someone@example.com' : id]),
  )

const routes: Route[] = Object.entries(modules)
  .flatMap(([file, exports]) =>
    METHODS.flatMap((m) => {
      const handler = exports[`onRequest${m}`]
      if (typeof handler !== 'function') return []
      const method = m.toUpperCase()
      return [
        { key: `${method} ${pathOf(file, '1')}`, file, path: pathOf(file, '1'), method, handler: handler as Handler },
      ]
    }),
  )
  .sort((a, b) => a.key.localeCompare(b.key))

/** The access-request and admin routes are the old address's: a session host answers them 404 before anything. */
const OLD_ADDRESS_ONLY = (r: Route) => r.path.startsWith('/api/access/') && r.path !== '/api/access/status'
/** What a session host does with no one signed in, signing in and the App Store's notices: no entitlement applies. */
const PUBLIC = (r: Route) => isPublicRoute(r.method, r.path)
const writes = routes.filter((r) => !READS.has(r.method) && !OLD_ADDRESS_ONLY(r) && !PUBLIC(r))
const reads = routes.filter((r) => READS.has(r.method) && !OLD_ADDRESS_ONLY(r))

let sqlite: DatabaseSync
let world: World
let env: Env

function addUser(freeReason: string | null): number {
  return (
    sqlite
      .prepare(
        "INSERT INTO users (email, free_reason, welcomed_at, created_at) VALUES ('p@example.com', ?, '2027-01-01', '2027-01-01') RETURNING id",
      )
      .get(freeReason) as { id: number }
  ).id
}

const signIn = async (userId: number) =>
  (await createSession(env.DB, { userId, provider: 'apple', surface: 'ios' })).token

const call = (
  route: Route,
  token: string,
  id = '1',
) =>
  invokeAsSession(route.handler, env, {
    path: pathOf(route.file, id),
    method: route.method,
    token,
    params: paramsOf(route.file, id),
  })

beforeAll(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

beforeEach(() => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = withSessionHost(world.env)
  vi.mocked(getEntitlement).mockClear()
})

describe('the route list', () => {
  it('is read from the files and holds writes of every kind', () => {
    expect(writes.length).toBeGreaterThan(40)
    expect(writes.map((r) => r.key)).toEqual(
      expect.arrayContaining([
        'POST /api/expenses/transactions',
        'DELETE /api/capture-keys/1',
        'DELETE /api/push-subscriptions/1',
        'POST /api/capture-keys',
        'PUT /api/push-settings',
      ]),
    )
  })
})

describe('on a session host, the routes that need no session', () => {
  it('never ask for the entitlement, signed in or not', async () => {
    const token = await signIn(addUser(null))
    const open = routes.filter(PUBLIC)

    expect(open.map((r) => r.key).sort()).toEqual([
      'GET /api/auth/google/callback',
      'GET /api/auth/ios/return',
      'GET /api/auth/ways',
      'POST /api/auth/apple/callback',
      'POST /api/auth/dev',
      'POST /api/auth/redeem',
      'POST /api/auth/review',
      'POST /api/auth/start',
      'POST /api/store/apple/notifications',
    ])
    for (const route of open) expect((await call(route, token)).status, route.key).not.toBe(402)
    expect(getEntitlement).not.toHaveBeenCalled()
  })
})

describe('on a session host, the old address’s own routes', () => {
  it('answer 404 to a signed-in person, whatever the method', async () => {
    const token = await signIn(addUser(null))
    const oldOnly = routes.filter(OLD_ADDRESS_ONLY)

    expect(oldOnly.length).toBeGreaterThanOrEqual(8)
    for (const route of oldOnly) expect((await call(route, token)).status, route.key).toBe(404)
  })
})

describe('on a session host, a person who is not entitled', () => {
  it('is refused every write that is not on the allowed list with 402 subscription_required', async () => {
    const token = await signIn(addUser(null))
    const answers: Record<string, string> = {}
    for (const route of writes) {
      if (isAllowedWrite(route.method, route.path)) continue
      const response = await call(route, token)
      answers[route.key] = `${response.status} ${(await response.json<{ code?: string }>()).code}`
    }

    expect(Object.keys(answers).length).toBeGreaterThan(40)
    expect(Object.entries(answers).filter(([, answer]) => answer !== '402 subscription_required')).toEqual([])
  })

  it('makes no change to the ledger or its revision when refused', async () => {
    const lapsed = addUser(null)
    const token = await signIn(lapsed)
    world.clearLog()
    for (const route of writes) if (!isAllowedWrite(route.method, route.path)) await call(route, token)

    expect(world.log.filter((sql) => !/^\s*SELECT/i.test(sql) && !/^UPDATE sessions/.test(sql))).toEqual([])
  })

  it('may make every write on the allowed list', async () => {
    const userId = addUser(null)
    const allowed = writes.filter((r) => isAllowedWrite(r.method, r.path))

    expect(allowed.map((r) => r.key).sort()).toEqual([
      'DELETE /api/account',
      'DELETE /api/capture-keys/1',
      'DELETE /api/push-subscriptions/1',
      'POST /api/account/sign-ins/finish',
      'POST /api/account/sign-ins/start',
      'POST /api/auth/sign-out',
      'POST /api/auth/sign-out-everywhere',
      'POST /api/auth/welcome',
      'POST /api/store/apple/refresh',
      'POST /api/store/apple/transactions',
      'POST /api/store/token',
    ])
    // Its own session for each: signing out ends the one it was made with.
    for (const route of allowed) expect((await call(route, await signIn(userId))).status, route.key).not.toBe(402)
  })

  it('reaches the routes of the allowed list that have no file yet, and nothing beside them', async () => {
    const token = await signIn(addUser(null))
    const reached = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    const at = (
      method: string,
      path: string,
    ) => invokeAsSession(reached, env, { method, path, token })

    for (const [method, path] of [
      ['POST', '/api/auth/sign-out'],
      ['POST', '/api/auth/sign-out-everywhere'],
      ['POST', '/api/auth/welcome'],
      ['POST', '/api/account/sign-ins/start'],
      ['POST', '/api/account/sign-ins/finish'],
      ['DELETE', '/api/account/sign-ins/h1'],
      ['DELETE', '/api/account'],
      ['POST', '/api/store/apple/transactions'],
    ] as const) {
      expect((await at(method, path)).status, `${method} ${path}`).toBe(204)
    }
    for (const [method, path] of [
      ['PUT', '/api/account'],
      ['POST', '/api/auth/starts'],
      ['DELETE', '/api/account/sign-ins'],
      ['POST', '/api/storefront'],
    ] as const) {
      expect((await at(method, path)).status, `${method} ${path}`).toBe(402)
    }
  })

  it('is held to the same list whatever the case or escapes of the path', async () => {
    const token = await signIn(addUser(null))
    const reached = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    const at = (
      method: string,
      path: string,
    ) => invokeAsSession(reached, env, { method, path, token })

    for (const [method, path] of [
      ['POST', '/API/AUTH/SIGN-OUT'],
      ['DELETE', '/api/Account'],
      ['DELETE', '/api/%61ccount/sign-ins/h1'],
      ['DELETE', '/api/Capture-Keys/7'],
      ['POST', '/api/Store/apple/transactions'],
    ] as const) {
      expect((await at(method, path)).status, `${method} ${path}`).toBe(204)
    }
    for (const [method, path] of [
      ['POST', '/api/Expenses/transactions'],
      ['PUT', '/API/ACCOUNT'],
      ['POST', '/api/%65xpenses/categories'],
      ['DELETE', '/api/account/sign-ins/a%2Fb/c'],
      ['POST', '/api/Storefront'],
    ] as const) {
      expect((await at(method, path)).status, `${method} ${path}`).toBe(402)
    }
  })

  it('may read every route: no GET is refused for want of a subscription', async () => {
    const token = await signIn(addUser(null))
    const answers: Record<string, number> = {}
    for (const route of reads) answers[route.key] = (await call(route, token)).status

    expect(reads.length).toBeGreaterThan(20)
    expect(Object.entries(answers).filter(([, status]) => [401, 402, 403, 503].includes(status))).toEqual([])
  })
})

describe('on a session host, a free person', () => {
  it('is refused no write for want of a subscription', async () => {
    const userId = addUser('gift')
    const answers: Record<string, number> = {}
    // Its own session for each route: signing out ends the one it was made with.
    for (const route of writes) answers[route.key] = (await call(route, await signIn(userId))).status

    expect(Object.entries(answers).filter(([, status]) => [401, 402, 403, 503].includes(status))).toEqual([])
  })
})

describe('when the entitlement cannot be read', () => {
  it('every write that needs it is a 503, never a pass', async () => {
    const token = await signIn(addUser('gift'))
    vi.mocked(getEntitlement).mockRejectedValue(new Error('D1_ERROR: no such table: users'))
    const answers: Record<string, number> = {}
    try {
      for (const route of writes) {
        if (isAllowedWrite(route.method, route.path)) continue
        answers[route.key] = (await call(route, token)).status
      }
    } finally {
      vi.mocked(getEntitlement).mockReset()
      vi.mocked(getEntitlement).mockImplementation(
        (await vi.importActual<typeof EntitlementModule>('../_shared/entitlement/entitlement')).getEntitlement,
      )
    }

    expect(Object.entries(answers).filter(([, status]) => status !== 503)).toEqual([])
  })

  it('a write by a free person is a 503 when the table is gone between the session and the guard', async () => {
    const token = await signIn(addUser('gift'))
    world.intercept((sql) => {
      if (/^SELECT id, legacy_owner/.test(sql)) sqlite.exec('PRAGMA foreign_keys = OFF; DROP TABLE IF EXISTS users')
    })
    const route = writes.find((r) => r.key === 'POST /api/expenses/transactions') as Route

    const response = await call(route, token)
    expect(response.status).toBe(503)
    expect(world.log.some((sql) => /INSERT INTO transactions/.test(sql))).toBe(false)
  })
})

describe('on an Access host', () => {
  it.each([
    ['unset', undefined],
    ['naming another host', 'keel.example'],
  ])('no route ever asks for the entitlement, SESSION_HOSTS %s', async (_name, sessionHosts) => {
    const accessEnv: Env = sessionHosts === undefined ? world.env : { ...world.env, SESSION_HOSTS: sessionHosts }
    const answers: Record<string, number> = {}
    for (const route of routes) {
      const response = await invokeExpenseApiRoute({
        handler: route.handler,
        repo: createD1ExpenseRepository(accessEnv),
        env: accessEnv,
        url: `https://expenses.test${route.path}`,
        method: route.method,
        params: paramsOf(route.file, '1'),
        email: OWNER,
      })
      answers[route.key] = response.status
    }

    expect(Object.values(answers).filter((status) => status === 402)).toEqual([])
    expect(getEntitlement).not.toHaveBeenCalled()
  })

  it('while the same matrix on a session host asks for it', async () => {
    const token = await signIn(addUser(null))
    await call(writes.find((r) => r.key === 'POST /api/expenses/transactions') as Route, token)
    expect(getEntitlement).toHaveBeenCalled()
  })
})

describe('two people on a session host', () => {
  const MARK = 'Only-Ana-Has-This'

  it('never read each other’s rows on any route', async () => {
    const ana = addUser('gift')
    const ben = addUser('gift')
    const anaToken = await signIn(ana)
    const benToken = await signIn(ben)
    const post = async (
      handler: Handler,
      path: string,
      body: unknown,
    ) => {
      const response = await invokeAsSession(handler, env, { method: 'POST', path, token: anaToken, body })
      expect(response.status, path).toBe(201)
      return (await response.json<{ id: number }>()).id
    }
    const account = await post(postAccount, '/api/expenses/accounts', {
      name: `${MARK} account`,
      kind: 'debit',
      settlement: 'immediate',
      active: true,
    })
    const category = await post(postCategory, '/api/expenses/categories', {
      name: `${MARK} category`,
      monthlyBudgetCents: 1000,
      sortOrder: 1,
      active: true,
    })
    const transaction = await post(postTransaction, '/api/expenses/transactions', {
      date: '2027-03-02',
      budgetMonth: '2027-03',
      description: `${MARK} payment`,
      accountId: account,
      categoryId: category,
      type: 'expense',
      amountCents: 4200,
      cancelled: false,
    })

    const seen: string[] = []
    for (const route of reads) {
      for (const id of ['1', String(account), String(category), String(transaction)]) {
        const body = await (await call(route, benToken, id)).text()
        if (body.includes(MARK) || body.includes(`u${ana}`)) seen.push(`${route.key} with ${id}`)
      }
    }
    expect(seen).toEqual([])

    const own = await call(reads.find((r) => r.key === 'GET /api/expenses/reference') as Route, anaToken)
    expect(await own.text()).toContain(MARK)
  })
})
