/**
 * The store routes over the real migrations and the real middleware, on a session host, with Apple in memory
 * (`FakeAppleStoreApi`) and a fixed moment. People and sessions are made by the test; every tag and token is made at
 * run time. The test hands in the database (`migratedDatabase()` and `sqliteD1`), which only Node has.
 */
import { FakeAppleStoreApi } from '../apple/fakeAppleStoreApi'
import type { AppleStoreApi } from '../apple/appleStoreApi'
import { createSession } from '../auth/sessions'
import type { Env } from '../env'
import { claimRoute } from '../store/claim'
import { refreshRoute } from '../store/refresh'
import { storeRead, type StoreHandler } from '../store/storeRoute'
import { tokenRoute } from '../store/token'
import { TEST_APPLE } from './appleTesting'
import { createExpenseWorld, type World } from './expenseWorld'
import { invokeAsSession, withSessionHost } from './invokeAsSession'

type SqlValue = string | number | null

/** What the tests use of `node:sqlite`'s `DatabaseSync`. */
export interface StoreSqlite {
  prepare(sql: string): {
    run(...args: SqlValue[]): unknown
    get(...args: SqlValue[]): unknown
    all(...args: SqlValue[]): unknown[]
  }
  exec(sql: string): void
}

/** The store's settings as a deployment that sells would have them, with visibly fake values. */
export const STORE_SETTINGS = {
  APPLE_BUNDLE_ID: TEST_APPLE.bundleId,
  APPLE_PRODUCT_IDS: TEST_APPLE.productIds.join(','),
} as const

export const STORE_PATHS = {
  token: '/api/store/token',
  claim: '/api/store/apple/transactions',
  refresh: '/api/store/apple/refresh',
} as const

export type StoreRoute = keyof typeof STORE_PATHS

export interface CallOptions {
  body?: unknown
  rawBody?: BodyInit
  method?: string
  headers?: Record<string, string>
}

/** Reads and writes the tests make straight on the tables. */
export interface StoreTables {
  addUser(options?: { free?: string; notEntitledSince?: string }): number
  rows(): Record<string, unknown>[]
  holderOf(originalTransactionId: string): number | null | undefined
  clockOf(userId: number): string | null
}

export interface StoreWorld extends StoreTables {
  sqlite: StoreSqlite
  world: World
  env: Env
  apple: FakeAppleStoreApi
  /** The moment every route sees; a test moves it. */
  now: Date
  /** What the routes get as Apple; null plays a store whose key settings are missing. */
  appleFor: AppleStoreApi | null
  handlers: Record<StoreRoute, StoreHandler>
  signIn(userId: number): Promise<string>
  call(
    route: StoreRoute,
    token: string,
    options?: CallOptions,
  ): Promise<Response>
  claim(
    token: string,
    transactionId: string,
  ): Promise<Response>
  /** The caller's store tag, made through the token route. */
  tagOf(token: string): Promise<string>
}

function storeTables(sqlite: StoreSqlite): StoreTables {
  const one = <T>(
    sql: string,
    ...args: SqlValue[]
  ) => sqlite.prepare(sql).get(...args) as T | undefined
  return {
    addUser: ({ free, notEntitledSince } = {}) =>
      (
        one<{ id: number }>(
          `INSERT INTO users (email, free_reason, not_entitled_since, welcomed_at, created_at)
         VALUES ('person@example.com', ?, ?, '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z') RETURNING id`,
          free ?? null,
          notEntitledSince ?? null,
        ) as { id: number }
      ).id,
    rows: () =>
      sqlite.prepare('SELECT * FROM apple_subscriptions ORDER BY original_transaction_id').all() as Record<
        string,
        unknown
      >[],
    holderOf: (id) =>
      one<{ user_id: number | null }>('SELECT user_id FROM apple_subscriptions WHERE original_transaction_id = ?', id)
        ?.user_id,
    clockOf: (userId) =>
      one<{ not_entitled_since: string | null }>('SELECT not_entitled_since FROM users WHERE id = ?', userId)
        ?.not_entitled_since ?? null,
  }
}

function callStore(
  self: StoreWorld,
  route: StoreRoute,
  token: string,
  options: CallOptions,
): Promise<Response> {
  return invokeAsSession(options.method === 'GET' ? storeRead : self.handlers[route], self.env, {
    path: STORE_PATHS[route],
    method: options.method ?? 'POST',
    token,
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.rawBody !== undefined ? { rawBody: options.rawBody } : {}),
    ...(options.headers ? { headers: options.headers } : {}),
  })
}

export function createStoreWorld(
  database: { sqlite: StoreSqlite; d1: D1Database },
  now: Date,
): StoreWorld {
  const { sqlite } = database
  const world = createExpenseWorld(sqlite, database.d1)
  const self: StoreWorld = {
    ...storeTables(sqlite),
    sqlite,
    world,
    env: { ...withSessionHost(world.env), ...STORE_SETTINGS },
    apple: new FakeAppleStoreApi(new Request('http://localhost/'), {
      bundleId: TEST_APPLE.bundleId,
      productIds: TEST_APPLE.productIds,
      now: () => self.now.getTime(),
    }),
    now,
    appleFor: null,
    handlers: {} as Record<StoreRoute, StoreHandler>,
    signIn: async (userId) => (await createSession(self.env.DB, { userId, provider: 'apple', surface: 'ios' })).token,
    call: (
      route,
      token,
      options = {},
    ) => callStore(self, route, token, options),
    claim: (
      token,
      transactionId,
    ) => self.call('claim', token, { body: { transactionId } }),
    tagOf: async (token) => (await (await self.call('token', token)).json<{ token: string }>()).token,
  }
  self.appleFor = self.apple
  const deps = { apple: () => Promise.resolve(self.appleFor), now: () => self.now }
  self.handlers = { token: tokenRoute(deps), claim: claimRoute(deps), refresh: refreshRoute(deps) }
  return self
}

/** `env` without `names`, as a deployment that never set them has it. */
export function withoutSettings(
  env: Env,
  ...names: (keyof Env)[]
): Env {
  const copy = { ...env }
  for (const name of names) delete copy[name]
  return copy
}
