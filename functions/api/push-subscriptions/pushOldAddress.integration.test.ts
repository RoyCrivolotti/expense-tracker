// @vitest-environment node
/**
 * The address where Cloudflare Access signs people in, whether the app's own sign-in is not set up, set to nothing or on
 * for another host: its devices are saved in no session, told things for ever, and no sign-in route is there to name one.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { createD1PushRepository } from '#functions/_shared/adapters/d1PushRepository.ts'
import { OTHER, OWNER, createExpenseWorld, type Handler, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as devRoute } from '../auth/dev'
import { onRequestPost as redeemRoute } from '../auth/redeem'
import { onRequestDelete as remove } from './[id]'
import { onRequestGet as list, onRequestPut as save } from './index'

const START = new Date('2027-03-01T09:00:00.000Z')
const YEARS_ON = new Date('2030-03-01T09:00:00.000Z')
const PATH = '/api/push-subscriptions'
const ONE = '00000000-0000-4000-8000-000000000001'
const TWO = '00000000-0000-4000-8000-000000000002'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START })
  let made = 0
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const device = (name: string) => ({
  endpoint: `https://web.push.apple.com/${name}`,
  keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'a'.repeat(22) },
  label: name,
  timeZone: 'Europe/Madrid',
})

interface Call {
  path: string
  method?: string
  body?: unknown
  headers?: Record<string, string>
  params?: Record<string, string>
  email?: string
}

/** Asks `handler` at the old address, as the person Access names, and answers the status and the body. */
async function answer(
  { env }: World,
  handler: Handler,
  { path, headers, ...call }: Call,
): Promise<[number, unknown]> {
  const response = await invokeExpenseApiRoute({
    handler,
    repo: createD1ExpenseRepository(env),
    env,
    // No session host, and a local one, where the Access header needs no signature.
    url: `http://127.0.0.1${path}`,
    method: 'GET',
    email: OWNER,
    host: 'as-given',
    ...(headers ? { extraHeaders: headers } : {}),
    ...call,
  })
  return [response.status, await response.json<unknown>()]
}

it.each([
  ['not set up', {}],
  ['set to nothing', { SESSION_HOSTS: '' }],
  ['on for another host', { SESSION_HOSTS: 'keel.example' }],
])('with the new sign-in %s, saves, lists, sends to and removes devices as ever', async (_what, settings) => {
  const sqlite = migratedDatabase()
  const world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  Object.assign(world.env, settings, { AUTH_DEV_SIGN_IN: '1' })
  const token = 'x'.repeat(43)
  const headers = { cookie: `__Host-keel_session=${token}; keel_session=${token}` }
  const stored = () => sqlite.prepare('SELECT id, owner, session_hash FROM push_subscriptions ORDER BY id').all()
  const listed = (
    id: string,
    label: string,
  ) => ({ id, label, createdAt: START.toISOString(), lastSentAt: null, lastStatus: null })

  expect(await answer(world, save, { path: PATH, method: 'PUT', body: device('one') })).toEqual([200, { id: ONE }])
  expect(await answer(world, save, { path: PATH, method: 'PUT', body: device('two'), headers })).toEqual([
    200,
    { id: TWO },
  ])
  const both = [
    { id: ONE, owner: OWNER, session_hash: null },
    { id: TWO, owner: OWNER, session_hash: null },
  ]
  expect(stored()).toEqual(both)

  for (const [route, path, rest] of [
    [redeemRoute, '/api/auth/redeem', { handover: token, verifier: token }],
    [devRoute, '/api/auth/dev', { email: OWNER }],
  ] as const) {
    const body = { ...rest, pushDevices: [ONE] }
    const options = { path, method: 'POST', body, headers: { ...headers, 'sec-fetch-site': 'same-origin' } }
    expect(await answer(world, route, options)).toEqual([404, { error: 'Not found' }])
  }
  expect(stored()).toEqual(both)
  expect(sqlite.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 })

  vi.setSystemTime(YEARS_ON)
  expect(await answer(world, list, { path: PATH, headers })).toEqual([
    200,
    { devices: [listed(TWO, 'two'), listed(ONE, 'one')], settings: { mode: 'daily', timeZone: 'Europe/Madrid' } },
  ])
  const targets = await createD1PushRepository(world.env).listTargets(OWNER, YEARS_ON.toISOString())
  expect(targets.map((t) => [t.id, t.signedInUntil])).toEqual([
    [ONE, null],
    [TWO, null],
  ])

  const removal = { path: `${PATH}/${ONE}`, method: 'DELETE', params: { id: ONE } }
  expect((await answer(world, remove, { ...removal, email: OTHER }))[0]).toBe(404)
  expect(await answer(world, remove, removal)).toEqual([200, { ok: true }])
  expect(stored()).toEqual([both[1]])
})
