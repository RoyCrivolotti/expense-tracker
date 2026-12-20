// @vitest-environment node
/**
 * What a browser may keep of the API's answers, for every route that can be read, found from the files, over the real
 * middleware and SQL. What it keeps outlives the session and can be read with no network, so on a computer, which
 * someone else may use next, it is nothing. Everywhere else it is the list below, and a route that adds to it has to be
 * named here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createSession, hashSessionToken, type Surface } from '../_shared/auth/sessions'
import { createD1ExpenseRepository } from '../_shared/adapters/d1ExpenseRepository'
import type { Env } from '../_shared/env'
import { OWNER, createExpenseWorld, pinClock, type Handler, type World } from '../_shared/testing/expenseWorld'
import { invokeAsSession, withSessionHost } from '../_shared/testing/invokeAsSession'
import { invokeExpenseApiRoute } from '../_shared/testing/invokeExpenseApiRoute'
import { seedLedger, type SeededIds } from '../_shared/testing/seedLedger'

const modules = import.meta.glob<{ onRequestGet?: Handler; onRequest?: Handler }>(
  ['./**/*.ts', '!./**/*.test.ts', '!./_middleware.ts'],
  { eager: true },
)

const NOT_KEPT = 'private, no-store'
const ASKS_FIRST = 'private, no-cache'

/** The only answers a browser may keep, on a phone and at the old address. */
const KEPT: Record<string, string> = {
  '/api/expenses/reference': ASKS_FIRST,
  '/api/expenses/transactions/months': ASKS_FIRST,
  '/api/expenses/cube': ASKS_FIRST,
  '/api/expenses/series': ASKS_FIRST,
  '/api/expenses/usage': ASKS_FIRST,
  '/api/expenses/attachments': ASKS_FIRST,
  '/api/expenses/attachments/[id]': 'private, max-age=31536000, immutable',
}

/** What a route needs to be asked for a success. */
const QUERY: Record<string, string> = {
  '/api/expenses/transactions/months': '?from=2026-10&to=2026-10',
  '/api/expenses/cube': '?from=2026-10&to=2026-10',
  '/api/expenses/descriptions/suggest': '?q=ma&limit=5',
  '/api/expenses/export': '?table=transactions',
}

interface Route {
  name: string
  handler: Handler
}

const readable: Route[] = Object.entries(modules).flatMap(([file, { onRequestGet, onRequest }]) => {
  const handler = onRequestGet ?? onRequest
  const name = `/api${file.replace(/^\./, '').replace(/(\/index)?\.ts$/, '')}`
  return handler ? [{ name, handler }] : []
})

let sqlite: DatabaseSync
let world: World
let ids: SeededIds
let env: Env
let person: number

beforeAll(async () => {
  pinClock('2026-10-15')
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  ids = await seedLedger(world)
  // The same ledger for a session as for the address, so each route answers both with the same rows.
  person = (
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES (?, ?, 'gift', '2026-01-01') RETURNING id",
      )
      .get(OWNER, OWNER) as { id: number }
  ).id
  env = withSessionHost(world.env)
})

afterAll(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const callOf = ({ name }: Route) => {
  const id = name.startsWith('/api/expenses/attachments') ? ids.attachment : ids.transactions[0]
  return { path: name.replace('[id]', String(id)) + (QUERY[name] ?? ''), params: { id: String(id) } }
}

async function asSession(
  route: Route,
  surface: Surface,
  headers: Record<string, string> = {},
): Promise<Response> {
  const { token } = await createSession(env.DB, { userId: person, provider: 'google', surface })
  return invokeAsSession(route.handler, env, { ...callOf(route), token, headers })
}

function atOldAddress(
  route: Route,
  settings: Partial<Env>,
): Promise<Response> {
  const { path, params } = callOf(route)
  return invokeExpenseApiRoute({
    handler: route.handler,
    repo: createD1ExpenseRepository(world.env),
    env: { ...world.env, ...settings },
    url: `http://localhost${path}`,
    email: OWNER,
    params,
  })
}

const kept = (response: Response) => response.headers.get('cache-control')
const routeNamed = (name: string) => readable.find((route) => route.name === name) as Route

it('the routes are read from the files, and each kept one is asked for a success', async () => {
  expect(readable.length).toBeGreaterThan(20)
  for (const name of Object.keys(KEPT)) {
    expect((await asSession(routeNamed(name), 'computer')).status, name).toBe(200)
    expect((await atOldAddress(routeNamed(name), {})).status, name).toBe(200)
  }
})

describe('on a computer, on a host of the app’s own sign-in', () => {
  it.each(readable)('nothing is kept of $name', async (route) => {
    expect(kept(await asSession(route, 'computer'))).toMatch(/\bno-store\b/)
  })

  it('nothing is kept of a 304 either, which can meet what an earlier session left', async () => {
    const tag = (await asSession(routeNamed('/api/expenses/reference'), 'computer')).headers.get('etag') as string

    const again = await asSession(routeNamed('/api/expenses/reference'), 'computer', { 'if-none-match': tag })

    expect([again.status, kept(again)]).toEqual([304, NOT_KEPT])
  })

  it('a session of a kind this code does not know is taken for a computer’s', async () => {
    const { token } = await createSession(env.DB, { userId: person, provider: 'google', surface: 'web' })
    sqlite.prepare("UPDATE sessions SET surface = 'fridge' WHERE token_hash = ?").run(await hashSessionToken(token))
    const route = routeNamed('/api/expenses/reference')

    expect(kept(await invokeAsSession(route.handler, env, { ...callOf(route), token }))).toBe(NOT_KEPT)
  })
})

describe.each(['web', 'ios'] as const)('on a phone (%s), on a host of the app’s own sign-in', (surface) => {
  it.each(readable)('$name is kept as the list says', async (route) => {
    expect(kept(await asSession(route, surface))).toMatch(KEPT[route.name] ?? /\bno-store\b/)
  })
})

describe.each<[string, Partial<Env>]>([
  ['unset', {}],
  ['empty', { SESSION_HOSTS: '' }],
  ['on for another host', { SESSION_HOSTS: 'keel.example' }],
])('at the old address, with the app’s own sign-in %s', (_, settings) => {
  it.each(readable)('$name is kept as the list says', async (route) => {
    const response = await atOldAddress(route, settings)

    expect(kept(response)).toBe(KEPT[route.name] ?? NOT_KEPT)
    expect(response.headers.get('clear-site-data')).toBeNull()
  })
})
