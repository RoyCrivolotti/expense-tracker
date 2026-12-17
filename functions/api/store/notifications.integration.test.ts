// @vitest-environment node
/**
 * The App Store's notices, posted by a stranger through the real middleware on a session host, over the real
 * migrations, with Apple in memory. Each breaking case names what a forger, a flood or a failure tries, and fails if
 * the line that stops it is taken out. Every notice is signed in the test with a key made at run time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { APPLE_HOSTS } from '#functions/_shared/apple/appleClient.ts'
import type { AppleErrorKind, AppleStoreApi } from '#functions/_shared/apple/appleStoreApi.ts'
import {
  NOTICES_PER_MINUTE,
  NOTICES_TOTAL_PER_MINUTE,
  NOTICE_ASKS_PER_MINUTE,
  minuteOf,
} from '#functions/_shared/auth/rateCounter.ts'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { notificationsRoute } from '#functions/_shared/store/notifications.ts'
import { storeRead } from '#functions/_shared/store/storeRoute.ts'
import {
  TEST_APPLE,
  signedLikeApple,
  testAppleKey,
  testRenewalPayload,
  testTransactionPayload,
} from '#functions/_shared/testing/appleTesting.ts'
import { OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, type SessionCall } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createStoreWorld, withoutSettings, type StoreWorld } from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import * as noticeFile from './apple/notifications'

const PATH = '/api/store/apple/notifications'
const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 86_400_000
/** The last second of a leap day. */
const NOW = Date.UTC(2028, 1, 29, 23, 59, 59)
const HELD = '2000000000000001'
const iso = (ms: number) => new Date(ms).toISOString()

let s: StoreWorld
let logged: string[]
let posted: string[]

beforeEach(() => {
  logged = []
  posted = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a))).join(' '))
    })
  }
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  s.env = { ...s.env, SIGN_IN_RATE_KEY: ['rate', 'key', 'for', 'tests'].join('-') }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

interface NoticeFields {
  type?: unknown
  subtype?: string
  uuid?: string
  signedDate?: unknown
  bundleId?: string | undefined
  id?: unknown
  /** What the notice claims of the transaction, beside its id. */
  claims?: Parameters<typeof testTransactionPayload>[0]
  data?: unknown
}

const UUID = ['00000000', '0000', '4000', '8000', '0000000000aa'].join('-')

async function notice(fields: NoticeFields = {}): Promise<{ signedPayload: string }> {
  const signedTransactionInfo = await signedLikeApple({
    ...testTransactionPayload(fields.claims),
    originalTransactionId: 'id' in fields ? fields.id : HELD,
  })
  const signedPayload = await signedLikeApple({
    notificationType: 'type' in fields ? fields.type : 'DID_RENEW',
    ...(fields.subtype === undefined ? {} : { subtype: fields.subtype }),
    notificationUUID: fields.uuid ?? UUID,
    version: '2.0',
    signedDate: 'signedDate' in fields ? fields.signedDate : s.now.getTime(),
    data:
      'data' in fields
        ? fields.data
        : {
            bundleId: 'bundleId' in fields ? fields.bundleId : TEST_APPLE.bundleId,
            environment: 'Production',
            signedTransactionInfo,
          },
  })
  posted.push(signedPayload, signedTransactionInfo)
  return { signedPayload }
}

const handler = () => notificationsRoute({ apple: () => Promise.resolve(s.appleFor), now: () => s.now })

/** Posts as Apple does: no cookie, no browser headers. */
const post = (
  body: unknown,
  call: Partial<SessionCall> & { from?: string } = {},
) =>
  invokeAsSession(handler(), s.env, {
    path: PATH,
    method: 'POST',
    ...(call.rawBody === undefined ? { body } : {}),
    ...call,
    headers: { 'cf-connecting-ip': call.from ?? '203.0.113.7', ...call.headers },
  })

const tell = async (fields: NoticeFields = {}) => (await post(await notice(fields))).status

/** A subscription Keel holds, asked about yesterday, and what Apple would say of it now. */
function held(
  row: {
    id?: string
    userId?: number | null
    status?: number
    expires?: number
    signed?: number
    checked?: number
    environment?: 'Production' | 'Sandbox'
    autoRenew?: number
  } = {},
): number | null {
  const now = s.now.getTime()
  const userId = row.userId === undefined ? s.addUser() : row.userId
  s.sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
       VALUES (?, ?, ?, 'test_monthly', ?, ?, ?, 0, ?, ?, '2027-01-01T00:00:00.000Z')`,
    )
    .run(
      row.id ?? HELD,
      userId,
      row.environment ?? 'Production',
      row.status ?? 1,
      iso(row.expires ?? now + 10 * DAY),
      row.autoRenew ?? 1,
      iso(row.signed ?? now - DAY),
      iso(row.checked ?? now - DAY),
    )
  return userId
}

const appleSays = (
  fields: Parameters<StoreWorld['apple']['addPurchase']>[0] = {},
  status: Parameters<StoreWorld['apple']['addPurchase']>[1] = 1,
  renewal: Parameters<StoreWorld['apple']['addPurchase']>[2] = {},
) => s.apple.addPurchase({ originalTransactionId: HELD, ...fields }, status, renewal)

const asked = () => s.apple.calls.length
const counts = () => s.sqlite.prepare('SELECT * FROM sign_in_attempts ORDER BY bucket, who, minute').all()
const writesBesideCounts = () => s.world.log.filter((sql) => !/^\s*SELECT/i.test(sql) && !/sign_in_attempts/.test(sql))
const everything = () => ({
  rows: s.rows(),
  users: s.sqlite.prepare('SELECT * FROM users ORDER BY id').all(),
  revisions: s.sqlite.prepare('SELECT * FROM owner_revision').all(),
})
const stateOf = async (userId: number | null) => (await getEntitlement(s.env.DB, userId as number, s.now)).state

describe('breaking cases: the store is off, or the address is not a session host', () => {
  it('is a 404 with the settings or the key missing, and reads and counts nothing', async () => {
    held()
    const selling = s.env
    const body = await notice()
    s.world.clearLog()
    for (const env of [
      withoutSettings(selling, 'APPLE_BUNDLE_ID'),
      withoutSettings(selling, 'APPLE_PRODUCT_IDS'),
      { ...selling, APPLE_PRODUCT_IDS: ' , ' },
    ]) {
      s.env = env
      expect((await post(body)).status).toBe(404)
    }
    s.env = selling
    s.appleFor = null
    expect((await post(body)).status).toBe(404)
    expect(s.world.log).toEqual([])
  })

  it('is a 404 at today’s address, with SESSION_HOSTS unset, to the owner and to a stranger', async () => {
    held()
    const env = withoutSettings(s.env, 'SESSION_HOSTS')
    const body = await notice()
    s.world.clearLog()
    for (const email of [OWNER, false] as const) {
      const response = await invokeExpenseApiRoute({
        handler: handler(),
        repo: createD1ExpenseRepository(env),
        env,
        url: `https://expenses.test${PATH}`,
        method: 'POST',
        body,
        email,
      })
      expect(response.status).toBe(404)
    }
    expect(s.world.log).toEqual([])
    expect(asked()).toBe(0)
  })

  it('without the key addresses are hashed under, it is a 503 and nothing is written', async () => {
    held()
    s.env = { ...s.env, SIGN_IN_RATE_KEY: ' ' }
    s.world.clearLog()
    expect(await tell()).toBe(503)
    expect(s.world.log).toEqual([])
  })
})

describe('breaking cases: a notice is counted before anything else', () => {
  it(`notice ${NOTICES_PER_MINUTE + 1} of a minute from one address is 429 and writes nothing`, async () => {
    held()
    appleSays()
    const other = await notice({ id: '2000000000000099' })
    for (let i = 0; i < NOTICES_PER_MINUTE; i += 1) expect((await post(other)).status).toBe(200)
    const before = { counts: counts(), ...everything() }
    s.world.clearLog()
    const refused = await post(await notice())
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('1')
    expect(s.world.log.filter((sql) => !/sign_in_attempts/.test(sql))).toEqual([
      'SELECT 1 AS admitted WHERE changes() = 1',
    ])
    expect({ counts: counts(), ...everything() }).toEqual(before)
    expect(asked()).toBe(0)
    expect((await post(await notice(), { from: '203.0.113.8' })).status).toBe(200)
    s.now = new Date(NOW + SECOND)
    expect((await post(other)).status).toBe(200)
  })

  it('counts a body that is not a notice too, and asks the database nothing before the count', async () => {
    s.world.clearLog()
    expect((await post({})).status).toBe(400)
    expect(s.world.log.filter((sql) => !/sign_in_attempts|^SELECT 1 AS admitted/.test(sql))).toEqual([])
    expect(counts()).toEqual([
      { bucket: 'apple-notify:elsewhere', who: '*', minute: minuteOf(s.now), n: 1 },
      {
        bucket: 'apple-notify:elsewhere',
        who: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
        minute: minuteOf(s.now),
        n: 1,
      },
    ])
  })
})

describe('breaking cases: a body that is not a notice', () => {
  it('is a 400 whatever is wrong with it: nothing is asked and nothing written but the count', async () => {
    held()
    appleSays()
    const good = (await notice()).signedPayload
    const [head, middle, tail] = good.split('.') as [string, string, string]
    const encoded = (text: string) => btoa(text).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    const raw = (rawBody: string) => ({ rawBody, headers: { 'content-type': 'application/json' } })
    const cases: [string, unknown, Partial<SessionCall>?][] = [
      ['1 MB', undefined, raw(JSON.stringify({ signedPayload: good, pad: 'x'.repeat(1024 * 1024) }))],
      ['not JSON', undefined, raw('signedPayload=1')],
      ['empty', undefined, raw('')],
      ['null', undefined, raw('null')],
      ['nested past any reader', undefined, raw('['.repeat(60_000))],
      ['a list', [good]],
      ['a string', good],
      ['no payload', {}],
      ['the older shape of notice', { notification_type: 'DID_RENEW', unified_receipt: {} }],
      ['a number', { signedPayload: 1 }],
      ['two parts', { signedPayload: `${head}.${middle}` }],
      ['four parts', { signedPayload: `${good}.${tail}` }],
      ['an empty part', { signedPayload: `${head}.${middle}.` }],
      ['not base64url', { signedPayload: `${head}.{"a":1}.${tail}` }],
      ['a payload that is not JSON', { signedPayload: `${head}.${encoded('hello')}.${tail}` }],
      ['a payload that is a list', { signedPayload: `${head}.${encoded('[1]')}.${tail}` }],
      ['a payload nested past any reader', { signedPayload: `${head}.${encoded('['.repeat(30_000))}.${tail}` }],
      ['no type', await notice({ type: undefined })],
      ['no date', await notice({ signedDate: undefined })],
      ['a date as text', await notice({ signedDate: iso(NOW) })],
      ['a date before time', await notice({ signedDate: -1 })],
      ['a date in part milliseconds', await notice({ signedDate: 1.5 })],
      ['data that is a string', await notice({ data: HELD })],
      [
        'a transaction that is not signed',
        await notice({ data: { bundleId: TEST_APPLE.bundleId, signedTransactionInfo: HELD } }),
      ],
      ['an id that is not digits', await notice({ id: `${HELD}' OR '1'='1` })],
      ['an id as a number', await notice({ id: Number(HELD) })],
      ['an id of 65 digits', await notice({ id: '1'.repeat(65) })],
    ]
    const before = everything()
    s.world.clearLog()
    for (const [name, body, call] of cases) {
      const response = await post(body, call)
      expect(`${name}: ${response.status}`).toBe(`${name}: 400`)
    }
    expect(writesBesideCounts()).toEqual([])
    expect(everything()).toEqual(before)
    expect(asked()).toBe(0)
  })
})

describe('breaking cases: a notice understood and left alone', () => {
  it('is a 200 with no call to Apple and no write: foreign, unknown, nobody’s, or about no subscription', async () => {
    held()
    held({ id: '2000000000000002', userId: null })
    held({ id: '2000000000000003', userId: 999 })
    for (const id of [HELD, '2000000000000002', '2000000000000003']) appleSays({ originalTransactionId: id })
    const before = everything()
    s.world.clearLog()
    expect(await tell({ bundleId: 'com.example.other' }), 'another app').toBe(200)
    expect(await tell({ bundleId: TEST_APPLE.bundleId.toUpperCase() }), 'this app in capitals').toBe(200)
    expect(await tell({ bundleId: undefined }), 'no app').toBe(200)
    expect(await tell({ id: '2000000000000099' }), 'unknown').toBe(200)
    expect(await tell({ id: '2000000000000002' }), 'a removed person’s').toBe(200)
    expect(await tell({ id: '2000000000000003' }), 'a person who is gone').toBe(200)
    expect(await tell({ type: 'TEST', data: { bundleId: TEST_APPLE.bundleId } }), 'a test').toBe(200)
    expect(await tell({ type: 'RENEWAL_EXTENSION', data: undefined }), 'a summary').toBe(200)
    expect(writesBesideCounts()).toEqual([])
    expect(everything()).toEqual(before)
    expect(asked()).toBe(0)
    expect(counts()).toHaveLength(2)
  })

  it('a Sandbox row is not asked about while the sandbox is off, and is asked of the sandbox while it is on', async () => {
    const userId = held({ environment: 'Sandbox', expires: NOW - 2 * DAY })
    appleSays({ environment: 'Sandbox' })
    const before = everything()
    expect(await tell()).toBe(200)
    expect(asked()).toBe(0)
    expect(everything()).toEqual(before)
    s.env = { ...s.env, APPLE_ACCEPT_SANDBOX: '1' }
    expect(await tell()).toBe(200)
    expect(s.apple.calls).toEqual([{ call: 'getAllSubscriptionStatuses', id: HELD, environment: 'Sandbox' }])
    expect(await stateOf(userId)).toBe('paying')
  })
})

describe('breaking cases: whether the answer Keel holds already tells the news', () => {
  it.each([
    ['a month end', Date.UTC(2027, 3, 30, 23, 59, 59)],
    ['a leap day', NOW],
    ['one second past midnight', Date.UTC(2027, 2, 1, 0, 0, 1)],
    ['midnight', Date.UTC(2027, 0, 1)],
  ])('asks Apple at once only for a notice signed after the answer held, at %s', async (_name, now) => {
    s.now = new Date(now)
    const signed = now - 30 * SECOND
    held({ checked: now - 20 * SECOND, signed })
    appleSays()
    const before = everything()
    expect(await tell({ signedDate: signed - 1 })).toBe(200)
    expect(await tell({ signedDate: signed })).toBe(200)
    expect(everything()).toEqual(before)
    expect(asked()).toBe(0)
    expect(await tell({ signedDate: signed + 1 })).toBe(200)
    expect(asked()).toBe(1)
  })

  it('a card that recovers seconds after its grace ends is let in at once, not an hour later', async () => {
    const userId = held({ status: 4, expires: NOW - 16 * DAY })
    const purchase = appleSays({ expiresDate: NOW - 16 * DAY }, 3, { gracePeriodExpiresDate: NOW - SECOND })
    expect(await tell({ type: 'GRACE_PERIOD_EXPIRED' })).toBe(200)
    expect(await stateOf(userId)).toBe('billing_retry')
    s.now = new Date(NOW + 19 * SECOND)
    purchase.transaction = { ...purchase.transaction, purchaseDate: NOW + 18 * SECOND, expiresDate: NOW + 30 * DAY }
    purchase.status = 1
    expect(await tell({ type: 'DID_RENEW' })).toBe(200)
    expect(await stateOf(userId)).toBe('paying')
  })

  it('an answer Apple signed before the notice is stored, and the notice is wanted again', async () => {
    const userId = held()
    const purchase = appleSays({ expiresDate: NOW + 20 * DAY })
    const stale = await s.apple.getAllSubscriptionStatuses(HELD)
    s.appleFor = appleWith(() => Promise.resolve(stale))
    const refund = await notice({ type: 'REFUND', signedDate: NOW + 1 })
    const response = await post(refund)
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(s.rows()[0]).toMatchObject({ expires_at: iso(NOW + 20 * DAY), apple_signed_at: iso(NOW) })
    purchase.transaction = { ...purchase.transaction, revocationDate: NOW }
    purchase.status = 5
    s.appleFor = s.apple
    s.now = new Date(NOW + 60 * MINUTE)
    expect((await post(refund)).status).toBe(200)
    expect(await stateOf(userId)).toBe('refunded')
  })

  it('with this server’s clock behind Apple’s, a refund signed after the answer held is still asked about', async () => {
    // Apple's clock is two seconds ahead: what it signs is dated in our future.
    const userId = held({ checked: NOW - SECOND, signed: NOW + SECOND })
    const refund = appleSays({ revocationDate: NOW + 1900 }, 5)
    s.appleFor = appleWith(async (...call) => {
      const answer = await s.apple.getAllSubscriptionStatuses(...call)
      for (const last of answer.groups.flatMap((group) => group.lastTransactions)) {
        last.transaction = { ...refund.transaction, signedDate: NOW + 2 * SECOND }
      }
      return answer
    })
    expect(await tell({ type: 'REFUND', signedDate: NOW + 1900 })).toBe(200)
    expect(asked()).toBe(1)
    s.now = new Date(NOW + 2 * SECOND)
    expect(await stateOf(userId)).toBe('refunded')
  })

  it('a check that Apple did not answer is not taken as having heard the news', async () => {
    const userId = held({ signed: NOW - DAY, checked: NOW - DAY })
    const token = await s.signIn(userId as number)
    appleSays({ revocationDate: NOW - MINUTE }, 5)
    s.apple.failNext('getAllSubscriptionStatuses', 'unavailable')
    expect((await s.call('refresh', token)).status).toBe(200)
    expect(s.rows()[0]).toMatchObject({ checked_at: iso(NOW), apple_signed_at: iso(NOW - DAY) })
    // The refund was signed before that check. Saying "heard" would lose it.
    expect(await tell({ type: 'REFUND', signedDate: NOW - MINUTE })).toBe(200)
    expect(asked()).toBe(2)
    expect(await stateOf(userId)).toBe('refunded')
  })

  it('a notice the answer held covers is asked about again after a minute, and not before', async () => {
    held()
    appleSays()
    const same = await notice()
    expect((await post(same)).status).toBe(200)
    for (const second of [1, 30, 59]) {
      s.now = new Date(NOW + second * SECOND)
      expect((await post(same)).status).toBe(200)
      expect(asked(), `second ${second}`).toBe(1)
    }
    s.now = new Date(NOW + MINUTE)
    expect((await post(same)).status).toBe(200)
    expect(asked()).toBe(2)
  })

  it('a check dated in the future, or a date that cannot be read, holds nothing back', async () => {
    held({ checked: NOW + DAY, signed: NOW + DAY })
    appleSays()
    expect(await tell()).toBe(200)
    expect(asked()).toBe(1)
    s.sqlite.prepare("UPDATE apple_subscriptions SET checked_at = 'soon'").run()
    expect(await tell()).toBe(200)
    expect(asked()).toBe(2)
    s.sqlite.prepare("UPDATE apple_subscriptions SET apple_signed_at = 'soon'").run()
    expect(await tell()).toBe(200)
    expect(asked()).toBe(3)
  })
})

describe('breaking cases: Apple cannot be asked', () => {
  it.each<AppleErrorKind>([
    'unavailable',
    'timeout',
    'rate_limited',
    'rejected',
    'malformed',
    'mismatch',
    'unauthorized',
    'not_found',
  ])('%s is a 503 that changes nothing, and the same notice sent again is checked again', async (kind) => {
    const userId = held({ expires: NOW - 2 * DAY })
    appleSays({ expiresDate: NOW + 28 * DAY })
    const before = everything()
    const same = await notice()
    s.apple.failNext('getAllSubscriptionStatuses', kind)
    const response = await post(same)
    expect(response.status).toBe(503)
    expect(everything()).toEqual(before)
    expect(await stateOf(userId)).toBe('lapsed')
    expect((await post(same)).status).toBe(200)
    expect(asked()).toBe(2)
    expect(await stateOf(userId)).toBe('paying')
  })

  it('an answer that does not hold the subscription, or holds one Keel does not sell, is a 503 and changes nothing', async () => {
    held()
    const before = everything()
    const purchase = appleSays({ productId: 'test_lifetime' })
    expect(await tell()).toBe(503)
    purchase.transaction = { ...purchase.transaction, productId: 'test_monthly', inAppOwnershipType: 'FAMILY_SHARED' }
    expect(await tell()).toBe(503)
    const nothing = { environment: 'Production', bundleId: TEST_APPLE.bundleId, appAppleId: null, groups: [] } as const
    s.appleFor = appleWith(() => Promise.resolve({ ...nothing, groups: [] }))
    expect(await tell()).toBe(503)
    expect(everything()).toEqual(before)
  })

  it('a failed check does not hold off the person’s own refresh', async () => {
    const userId = held({ expires: NOW - 2 * DAY })
    const token = await s.signIn(userId as number)
    appleSays()
    s.apple.failNext('getAllSubscriptionStatuses', 'timeout')
    expect(await tell()).toBe(503)
    const refreshed = await s.call('refresh', token)
    expect((await refreshed.json<{ entitlement: { state: string } }>()).entitlement.state).toBe('paying')
  })

  it('a database that fails the write is a 503, and the row and the clock stay as they were', async () => {
    const userId = held({ status: 1, expires: NOW + DAY })
    appleSays({ revocationDate: NOW - DAY }, 5)
    s.sqlite.exec(`CREATE TRIGGER no_clock BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'no'); END`)
    const before = everything()
    const same = await notice({ type: 'REFUND' })
    expect((await post(same)).status).toBe(503)
    expect(everything()).toEqual(before)
    s.sqlite.exec('DROP TRIGGER no_clock')
    expect((await post(same)).status).toBe(200)
    expect(await stateOf(userId)).toBe('refunded')
    expect(s.clockOf(userId as number)).toBe(iso(NOW - DAY))
  })
})

type AskStatuses = AppleStoreApi['getAllSubscriptionStatuses']

/** Apple with a test's own answer to the one call this route makes, and no other call. */
const appleWith = (getAllSubscriptionStatuses: AskStatuses) => ({ getAllSubscriptionStatuses }) as AppleStoreApi

/** `db` with a wait of `nap`'s length before and after every statement and batch, so requests interleave. */
function slowly(
  db: D1Database,
  nap: () => Promise<void>,
): D1Database {
  const raw = new WeakMap<D1PreparedStatement, D1PreparedStatement>()
  const statement = (inner: D1PreparedStatement): D1PreparedStatement => {
    const run = async <T>(work: () => Promise<T>) => {
      await nap()
      const result = await work()
      await nap()
      return result
    }
    const outer = {
      bind: (...values: unknown[]) => statement(inner.bind(...values)),
      first: () => run(() => inner.first()),
      all: () => run(() => inner.all()),
      run: () => run(() => inner.run()),
    } as unknown as D1PreparedStatement
    raw.set(outer, inner)
    return outer
  }
  return {
    prepare: (sql: string) => statement(db.prepare(sql)),
    batch: async (statements: D1PreparedStatement[]) => {
      await nap()
      const results = await db.batch(statements.map((outer) => raw.get(outer) ?? outer))
      await nap()
      return results
    },
  } as unknown as D1Database
}

describe('breaking cases: what someone who knows a real subscription id can make Keel do', () => {
  it(`sent all at once from many addresses, notices lead to ${NOTICE_ASKS_PER_MINUTE} calls to Apple and no more`, async () => {
    held()
    appleSays()
    const body = await notice()
    const { apple } = s
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    s.appleFor = appleWith(async (...call) => {
      const answer = await apple.getAllSubscriptionStatuses(...call)
      await slow
      return answer
    })
    const answers: number[] = []
    const all = Array.from({ length: 40 }, async (_, i) => {
      answers.push((await post(body, { from: `198.51.100.${i}` })).status)
    })
    // Every one is either refused or waiting on Apple before Apple answers any.
    await vi.waitFor(() => expect(answers.length + asked()).toBe(40))
    release()
    await Promise.all(all)
    expect(asked()).toBe(NOTICE_ASKS_PER_MINUTE)
    expect(answers.filter((status) => status === 429)).toHaveLength(40 - NOTICE_ASKS_PER_MINUTE)
  })

  it('while Apple fails, the calls are held to the same number, and another person’s news still gets through', async () => {
    held()
    const other = held({ id: '2000000000000002', expires: NOW - 2 * DAY })
    appleSays()
    appleSays({ originalTransactionId: '2000000000000002' })
    for (let i = 0; i < NOTICE_ASKS_PER_MINUTE; i += 1) s.apple.failNext('getAllSubscriptionStatuses', 'unavailable')
    const answers: number[] = []
    for (let i = 0; i < 20; i += 1) answers.push(await tell())
    expect(asked()).toBe(NOTICE_ASKS_PER_MINUTE)
    expect([...new Set(answers)].sort()).toEqual([429, 503])
    expect(await tell({ id: '2000000000000002' })).toBe(200)
    expect(await stateOf(other)).toBe('paying')
  })

  it('a forged renewal of an ended subscription and a forged refund of a live one change no one’s access', async () => {
    const ended = held({ status: 2, autoRenew: 0, expires: NOW - 5 * DAY })
    const live = held({ id: '2000000000000002', expires: NOW + 5 * DAY })
    appleSays({ expiresDate: NOW - 5 * DAY }, 2, { autoRenewStatus: 0 })
    appleSays({ originalTransactionId: '2000000000000002', expiresDate: NOW + 5 * DAY })
    expect(await tell({ type: 'DID_RENEW', claims: { expiresDate: NOW + 300 * DAY } })).toBe(200)
    expect(
      await tell({
        type: 'REFUND',
        id: '2000000000000002',
        claims: { revocationDate: NOW - DAY, expiresDate: NOW - DAY },
      }),
    ).toBe(200)
    expect([await stateOf(ended), await stateOf(live)]).toEqual(['lapsed', 'paying'])
    expect(s.clockOf(live as number)).toBeNull()
    expect(s.rows()).toMatchObject([
      { status: 2, expires_at: iso(NOW - 5 * DAY), revoked_at: null, checked_at: iso(NOW) },
      { status: 1, expires_at: iso(NOW + 5 * DAY), revoked_at: null, checked_at: iso(NOW) },
    ])
  })

  it('no word or date of a notice is stored, not even as the latest notice', async () => {
    held()
    appleSays()
    expect(
      await tell({ type: 'REFUND', subtype: 'FORGED', signedDate: NOW - 7, claims: { productId: 'forged' } }),
    ).toBe(200)
    const stored = JSON.stringify([everything(), counts()])
    for (const word of ['REFUND', 'FORGED', 'forged', UUID, iso(NOW - 7)]) expect(stored).not.toContain(word)
    expect(s.rows()[0]).toMatchObject({ last_notice_type: null, last_notice_subtype: null, last_notice_at: null })
  })

  it(`dated ahead and sent every second, a notice is checked ${NOTICE_ASKS_PER_MINUTE} times a minute and no more`, async () => {
    held()
    appleSays()
    s.now = new Date(NOW + SECOND)
    const answers: number[] = []
    for (let second = 0; second < 60; second += 1) {
      s.now = new Date(NOW + SECOND + second * SECOND)
      answers.push(await tell({ signedDate: NOW + DAY }))
    }
    expect(asked()).toBe(NOTICE_ASKS_PER_MINUTE)
    expect(answers).toEqual(answers.map((_, i) => (i < NOTICE_ASKS_PER_MINUTE ? 503 : 429)))
  })

  it('a real refund while a forger uses up the calls is stored by the forger’s own next notice', async () => {
    const userId = held({ expires: NOW + 9 * DAY })
    const purchase = appleSays({ expiresDate: NOW + 9 * DAY })
    const start = NOW + SECOND
    s.now = new Date(start)
    for (let i = 0; i < NOTICE_ASKS_PER_MINUTE; i += 1) await tell({ signedDate: NOW + DAY })
    purchase.transaction = { ...purchase.transaction, revocationDate: start }
    purchase.status = 5
    s.now = new Date(start + SECOND)
    expect(await tell({ type: 'REFUND' })).toBe(429)
    s.now = new Date(start + MINUTE)
    expect(await tell({ signedDate: NOW + DAY })).toBe(503)
    expect(await stateOf(userId)).toBe('refunded')
  })
})

describe('breaking cases: a flood', () => {
  const elsewhere = { bucket: 'apple-notify:elsewhere', who: '*', minute: minuteOf(new Date(NOW)) }
  const fill = () =>
    s.sqlite
      .prepare('INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES (?, ?, ?, ?)')
      .run(elsewhere.bucket, elsewhere.who, elsewhere.minute, NOTICES_TOTAL_PER_MINUTE)

  it('from anywhere but Apple’s own addresses does not turn Apple’s notices away', async () => {
    const userId = held()
    appleSays({ revocationDate: NOW - DAY }, 5)
    fill()
    const refund = await notice({ type: 'REFUND' })
    expect((await post(refund, { from: '203.0.113.9' })).status).toBe(429)
    expect((await post(refund, { from: '17.58.1.2' })).status).toBe(200)
    expect(await stateOf(userId)).toBe('refunded')
  })

  it('cannot choose Apple’s lane with a header of its own', async () => {
    fill()
    const body = await notice()
    for (const name of ['x-forwarded-for', 'x-real-ip', 'true-client-ip', 'forwarded']) {
      expect((await post(body, { headers: { [name]: '17.58.1.2' } })).status, name).toBe(429)
    }
  })

  it('a notice from Apple’s addresses is believed no more than any other', async () => {
    const userId = held({ status: 2, expires: NOW - 5 * DAY, autoRenew: 0 })
    appleSays({ expiresDate: NOW - 5 * DAY }, 2, { autoRenewStatus: 0 })
    const forged = await notice({ claims: { expiresDate: NOW + 300 * DAY } })
    expect((await post(forged, { from: '17.58.1.2' })).status).toBe(200)
    expect(await stateOf(userId)).toBe('lapsed')
  })
})

describe('breaking cases: the same Apple account subscribes again from another sign-in', () => {
  /** Ana's subscription ended nine days ago; Ben's sign-in has just bought it again, and Apple kept the id. */
  async function boughtAgain() {
    const ana = held({ status: 2, expires: NOW - 9 * DAY, autoRenew: 0 }) as number
    s.sqlite.prepare('UPDATE users SET not_entitled_since = ? WHERE id = ?').run(iso(NOW - 9 * DAY), ana)
    const ben = s.addUser({ notEntitledSince: iso(NOW - 40 * DAY) })
    const token = await s.signIn(ben)
    const purchase = appleSays({
      transactionId: HELD,
      appAccountToken: await s.tagOf(token),
      purchaseDate: NOW - SECOND,
      expiresDate: NOW + 30 * DAY,
    })
    return { ana, ben, token, purchase, again: await notice({ type: 'SUBSCRIBED', subtype: 'RESUBSCRIBE' }) }
  }
  const bensAlone = async (
    ana: number,
    ben: number,
  ) => {
    expect(s.holderOf(HELD)).toBe(ben)
    expect([await stateOf(ben), await stateOf(ana)]).toEqual(['paying', 'lapsed'])
    expect([s.clockOf(ben), s.clockOf(ana)]).toEqual([null, iso(NOW - 9 * DAY)])
  }

  it('claim, then notice: Ben has it, and the notice brings his row up to date', async () => {
    const { ana, ben, token, again } = await boughtAgain()
    expect((await s.claim(token, HELD)).status).toBe(200)
    s.now = new Date(NOW + 2 * MINUTE)
    expect((await post(again)).status).toBe(200)
    expect(s.rows()[0]).toMatchObject({ apple_signed_at: iso(NOW + 2 * MINUTE) })
    await bensAlone(ana, ben)
  })

  it('notice, then claim: the notice writes nothing and is heard, and the claim is taken', async () => {
    const { ana, ben, token, again } = await boughtAgain()
    const before = everything()
    expect((await post(again)).status).toBe(200)
    expect(everything()).toEqual(before)
    expect(asked()).toBe(1)
    expect((await s.claim(token, HELD)).status).toBe(200)
    await bensAlone(ana, ben)
  })

  it.each([1, 10, 29])('notice first and the claim %i days later, with more news every day between', async (days) => {
    const { ana, ben, token, again } = await boughtAgain()
    await post(again)
    for (let day = 1; day <= days; day += 1) {
      s.now = new Date(NOW + day * DAY)
      expect(await tell({ type: 'DID_CHANGE_RENEWAL_STATUS' })).toBe(200)
      expect([await stateOf(ben), await stateOf(ana)]).toEqual(['lapsed', 'lapsed'])
    }
    expect((await s.claim(token, HELD)).status).toBe(200)
    await bensAlone(ana, ben)
  })

  it('a purchase refunded before it is claimed does not make Ana’s row refunded', async () => {
    const { ana, token, purchase, again } = await boughtAgain()
    await post(again)
    purchase.transaction = { ...purchase.transaction, revocationDate: NOW }
    purchase.status = 5
    s.now = new Date(NOW + MINUTE)
    expect(await tell({ type: 'REFUND' })).toBe(200)
    expect(await stateOf(ana)).toBe('lapsed')
    expect((await s.claim(token, HELD)).status).toBe(200)
    expect(s.rows()[0]).toMatchObject({ status: 5 })
  })

  it('Ben’s account is gone, or the tag is nobody’s: the notice is Ana’s, as before', async () => {
    const { ana, ben, again } = await boughtAgain()
    for (const name of ['sessions WHERE user_id', 'users WHERE id']) {
      s.sqlite.prepare(`DELETE FROM ${name} = ?`).run(ben)
    }
    expect((await post(again)).status).toBe(200)
    expect(await stateOf(ana)).toBe('paying')
  })

  it('a row still active that Ben changed the plan of stays Ana’s and keeps being updated', async () => {
    const { ana, purchase } = await boughtAgain()
    s.sqlite.prepare('UPDATE apple_subscriptions SET status = 1, expires_at = ?').run(iso(NOW + DAY))
    expect(await tell({ type: 'DID_CHANGE_RENEWAL_PREF' })).toBe(200)
    expect(await stateOf(ana)).toBe('paying')
    expect(s.rows()[0]).toMatchObject({ user_id: ana, expires_at: iso(NOW + 30 * DAY) })
    purchase.transaction = { ...purchase.transaction, revocationDate: NOW }
    purchase.status = 5
    s.now = new Date(NOW + SECOND)
    expect(await tell({ type: 'REFUND' })).toBe(200)
    expect(await stateOf(ana)).toBe('refunded')
  })

  it('notices, Ana’s refresh and Ben’s claim all at once: Ben’s claim is taken every time', async () => {
    const real = s.env.DB
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const nap = async () => {
      for (let i = Math.floor(random() * 12); i > 0; i -= 1) await new Promise<void>((done) => setImmediate(done))
    }
    const { apple } = s
    for (let round = 0; round < 100; round += 1) {
      s.env = { ...s.env, DB: real }
      for (const name of ['apple_subscriptions', 'store_tokens', 'sign_in_attempts'])
        s.sqlite.exec(`DELETE FROM ${name}`)
      const { ana, ben, token } = await boughtAgain()
      const anasToken = await s.signIn(ana)
      s.env = { ...s.env, DB: slowly(real, nap) }
      s.appleFor = {
        getTransactionInfo: async (...call) => (await nap(), apple.getTransactionInfo(...call)),
        getAllSubscriptionStatuses: async (...call) => (await nap(), apple.getAllSubscriptionStatuses(...call)),
        setAppAccountToken: async (...call) => (await nap(), apple.setAppAccountToken(...call)),
      } as AppleStoreApi
      const [claimed] = await Promise.all([s.claim(token, HELD), tell(), s.call('refresh', anasToken), tell(), tell()])
      s.env = { ...s.env, DB: real }
      expect(claimed.status, `round ${round}`).toBe(200)
      await bensAlone(ana, ben)
    }
  }, 60_000)
})

describe('breaking cases: order', () => {
  it('an older answer from Apple never replaces a newer one, and is a 200', async () => {
    const userId = held({ signed: NOW + 5 * SECOND, checked: NOW - DAY })
    appleSays({ expiresDate: NOW - 9 * DAY }, 2)
    const before = everything()
    expect(await tell()).toBe(200)
    expect(asked()).toBe(1)
    expect(everything()).toEqual(before)
    expect(await stateOf(userId)).toBe('paying')
  })

  it('of two checks at once, the answer Apple signed later stays, whichever is written last', async () => {
    const userId = held()
    const purchase = appleSays({ revocationDate: NOW - MINUTE }, 5)
    const newer = await s.apple.getAllSubscriptionStatuses(HELD)
    purchase.transaction = { ...purchase.transaction, revocationDate: null }
    purchase.status = 1
    s.now = new Date(NOW - SECOND)
    const older = await s.apple.getAllSubscriptionStatuses(HELD)
    s.now = new Date(NOW)
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    const replies = [slow.then(() => older), Promise.resolve(newer)]
    s.appleFor = appleWith(() => replies.shift() as ReturnType<AskStatuses>)
    const first = tell()
    const second = tell({ type: 'REFUND' })
    expect(await Promise.race([first, second])).toBe(200)
    release()
    expect([await first, await second]).toEqual([200, 200])
    expect(await stateOf(userId)).toBe('refunded')
  })

  it('a subscription that leaves its person while Apple answers is not written for them; the notice is sent again', async () => {
    const first = held()
    const second = s.addUser({ notEntitledSince: iso(NOW - 9 * DAY) })
    appleSays({ expiresDate: NOW + 20 * DAY })
    const real = s.apple
    for (const next of [second, null]) {
      s.sqlite.prepare('UPDATE apple_subscriptions SET user_id = ?').run(first)
      s.appleFor = appleWith((...call) => {
        s.sqlite.prepare('UPDATE apple_subscriptions SET user_id = ?').run(next)
        return real.getAllSubscriptionStatuses(...call)
      })
      const before = s.rows()[0] as Record<string, unknown>
      expect(await tell()).toBe(503)
      expect(s.rows()).toEqual([{ ...before, user_id: next }])
    }
    s.appleFor = real
    s.sqlite.prepare('UPDATE apple_subscriptions SET user_id = ?').run(second)
    expect(await tell()).toBe(200)
    expect(await stateOf(second)).toBe('paying')
    expect(s.clockOf(second)).toBeNull()
  })
})

describe('what Apple’s answer does to access', () => {
  const MOMENTS: [string, number][] = [
    ['a second before midnight on 31 January', Date.UTC(2027, 0, 31, 23, 59, 59)],
    ['a second after midnight on 1 March', Date.UTC(2027, 2, 1, 0, 0, 1)],
    ['29 February', NOW],
    ['midnight at the year’s end', Date.UTC(2028, 0, 1)],
  ]
  const CHANGES: [
    string,
    (now: number) => Parameters<typeof appleSays>,
    { state: string; clock: (now: number) => number | null },
  ][] = [
    ['DID_RENEW', (now) => [{ expiresDate: now + 31 * DAY }], { state: 'paying', clock: () => null }],
    ['SUBSCRIBED', (now) => [{ expiresDate: now + 29 * DAY, offerType: 1 }], { state: 'trial', clock: () => null }],
    [
      'DID_RENEW',
      (now) => [{ productId: 'test_yearly', expiresDate: now + 366 * DAY }, 1, { autoRenewStatus: 0 }],
      { state: 'paying', clock: () => null },
    ],
    [
      'DID_FAIL_TO_RENEW',
      (now) => [{ expiresDate: now - SECOND }, 4, { gracePeriodExpiresDate: now + SECOND }],
      { state: 'grace', clock: () => null },
    ],
    [
      'GRACE_PERIOD_EXPIRED',
      (now) => [{ expiresDate: now - 16 * DAY }, 3, { gracePeriodExpiresDate: now - SECOND }],
      { state: 'billing_retry', clock: (now) => now - SECOND },
    ],
    [
      'EXPIRED',
      (now) => [{ expiresDate: now - SECOND }, 2, { autoRenewStatus: 0 }],
      { state: 'lapsed', clock: (now) => now - SECOND },
    ],
    [
      'REFUND',
      (now) => [{ expiresDate: now + 20 * DAY, revocationDate: now - SECOND }, 5],
      { state: 'refunded', clock: (now) => now - SECOND },
    ],
  ]

  for (const [when, now] of MOMENTS) {
    it.each(CHANGES)(`%s, at ${when}, is stored with the person’s clock`, async (type, says, { state, clock }) => {
      s.now = new Date(now)
      const userId = held({ expires: now + DAY })
      const [fields = {}, status, renewal] = says(now)
      appleSays(fields, status, renewal)
      expect(await tell({ type, signedDate: now - SECOND })).toBe(200)
      expect(await stateOf(userId)).toBe(state)
      const ended = clock(now)
      expect(s.clockOf(userId as number)).toBe(ended === null ? null : iso(ended))
      expect(s.rows()[0]).toMatchObject({
        user_id: userId,
        expires_at: iso(fields.expiresDate as number),
        apple_signed_at: iso(now),
        checked_at: iso(now),
        bound_at: '2027-01-01T00:00:00.000Z',
      })
    })
  }
})

describe('who may reach it, and as what', () => {
  it('takes Apple’s post with no cookie and no browser header, whatever it says its site or type is', async () => {
    const userId = held({ expires: NOW - 2 * DAY })
    appleSays()
    const rawBody = JSON.stringify(await notice())
    expect((await post(undefined, { rawBody, headers: { 'content-type': 'text/plain' } })).status).toBe(200)
    expect(await stateOf(userId)).toBe('paying')
    for (const site of ['cross-site', 'same-site', 'none']) {
      const headers = { 'sec-fetch-site': site, 'content-type': 'application/json' }
      expect((await post(undefined, { rawBody, headers })).status, site).toBe(200)
    }
  })

  it('is open in every spelling the router serves', async () => {
    for (const path of ['/api/store/apple/Notifications', '/API/STORE/APPLE/NOTIFICATIONS', `${PATH}/`]) {
      const headers = { 'sec-fetch-site': 'cross-site' }
      expect((await post(await notice({ id: '2000000000000099' }), { path, headers })).status, path).toBe(200)
    }
  })

  it('opens nothing beside it: other methods, its neighbours and other spellings need a session', async () => {
    const reached = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    for (const [method, path] of [
      ['GET', PATH],
      ['PUT', PATH],
      ['PATCH', PATH],
      ['DELETE', PATH],
      ['POST', `${PATH}/x`],
      ['POST', '/api/store/apple/notification'],
      ['POST', '/api/store/apple/notificationsx'],
      ['POST', '/api/store/apple'],
      ['POST', '/api/store/notifications'],
      ['POST', '/api/store/apple/refresh'],
      ['POST', '/api/store/apple/transactions'],
      ['POST', '/api/store/token'],
      ['POST', '/api/store/apple%2Fnotifications'],
      ['POST', '/api//store/apple/notifications'],
      ['POST', '/api/store/apple/notifications%20'],
      ['POST', '/api/store/apple/notifications;x'],
    ] as const) {
      s.world.clearLog()
      const call = (headers: Record<string, string>) => invokeAsSession(reached, s.env, { method, path, headers })
      expect((await call({})).status, `${method} ${path}`).toBe(401)
      if (method !== 'GET') {
        expect((await call({ 'sec-fetch-site': 'cross-site' })).status, `${method} ${path}`).toBe(403)
      }
      expect(s.world.log).toEqual([])
    }
    expect(reached).not.toHaveBeenCalled()
  })

  it('a read of it is a 405 like the other store routes', async () => {
    expect(noticeFile.onRequestGet).toBe(storeRead)
    const token = await s.signIn(s.addUser())
    expect((await invokeAsSession(noticeFile.onRequestGet, s.env, { path: PATH, token })).status).toBe(405)
  })

  it('a session sent with a notice is not read, and no ledger’s revision moves', async () => {
    const userId = held() as number
    const token = await s.signIn(userId)
    appleSays({ revocationDate: NOW - DAY }, 5)
    const revisions = everything().revisions
    s.world.clearLog()
    expect((await post(await notice(), { token })).status).toBe(200)
    expect(s.world.log.filter((sql) => /sessions|owner_revision/.test(sql))).toEqual([])
    expect(everything().revisions).toEqual(revisions)
    expect(await stateOf(userId)).toBe('refunded')
  })
})

describe('the answers and the log', () => {
  it('a notice heard is answered the same whether or not Keel holds the subscription', async () => {
    held()
    appleSays()
    const known = await (await post(await notice())).text()
    expect(await (await post(await notice({ id: '2000000000000099' }))).text()).toBe(known)
  })

  it('the log names what happened and holds no payload, transaction id or address', async () => {
    const userId = held()
    appleSays()
    const test = { type: 'TEST', data: { bundleId: TEST_APPLE.bundleId } }
    s.apple.failNext('getAllSubscriptionStatuses', 'timeout')
    for (const fields of [{}, {}, {}, { id: '2000000000000099' }, { id: 'x' }, test, { ...test, uuid: `${HELD}\n` }]) {
      await tell(fields)
    }
    await tell({ type: `${HELD} refunded`, id: '2000000000000099' })
    expect(logged).toEqual([
      JSON.stringify(`store: checking person ${userId}'s subscription after a notice failed (timeout)`),
      '{"event":"apple-notice","type":"DID_RENEW","outcome":"failed"}',
      '{"event":"apple-notice","type":"DID_RENEW","outcome":"stored"}',
      '{"event":"apple-notice","type":"DID_RENEW","outcome":"covered"}',
      '{"event":"apple-notice","type":"DID_RENEW","outcome":"unknown"}',
      `{"event":"apple-notice","type":"TEST","outcome":"nothing-to-check","uuid":"${UUID}"}`,
      '{"event":"apple-notice","type":"TEST","outcome":"nothing-to-check","uuid":null}',
      '{"event":"apple-notice","type":"OTHER","outcome":"unknown"}',
    ])
    const secrets = [...posted.flatMap((jws) => jws.split('.')), HELD, '2000000000000099', '203.0.113.7']
    expect(posted.length).toBeGreaterThan(10)
    for (const secret of secrets) expect(logged.filter((line) => line.includes(secret))).toEqual([])
  })
})

describe('the live route, with the real client and a stand-in for Apple’s two hosts', () => {
  /** Apple's hosts: each answers what `says` gives it, or "transaction id not found". */
  async function live(says: Partial<Record<'Production' | 'Sandbox', () => Promise<unknown>>>) {
    const sent: string[] = []
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input)
      const host = url.origin === APPLE_HOSTS.Production ? 'Production' : 'Sandbox'
      sent.push(`${host} ${url.pathname}`)
      const answer = await says[host]?.()
      return answer === undefined
        ? new Response(JSON.stringify({ errorCode: 4040010 }), { status: 404 })
        : new Response(JSON.stringify(answer), { status: 200 })
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const env = {
      ...s.env,
      APPLE_ACCEPT_SANDBOX: '1',
      APPLE_IAP_KEY_ID: TEST_APPLE.keyId,
      APPLE_IAP_ISSUER_ID: TEST_APPLE.issuerId,
      APPLE_IAP_PRIVATE_KEY: (await testAppleKey()).pem,
    }
    const body = await notice()
    const response = await invokeAsSession(noticeFile.onRequestPost, env, { path: PATH, method: 'POST', body })
    vi.useRealTimers()
    return { status: response.status, sent }
  }

  const statuses = (environment: 'Production' | 'Sandbox') => async () => ({
    environment,
    bundleId: TEST_APPLE.bundleId,
    data: [
      {
        subscriptionGroupIdentifier: '20000001',
        lastTransactions: [
          {
            originalTransactionId: HELD,
            status: 1,
            signedTransactionInfo: await signedLikeApple(
              testTransactionPayload({ environment, expiresDate: NOW + 31 * DAY, signedDate: NOW }),
            ),
            signedRenewalInfo: await signedLikeApple(testRenewalPayload({ environment, signedDate: NOW })),
          },
        ],
      },
    ],
  })

  it('stores what Apple’s own host answers', async () => {
    const userId = held({ expires: NOW - 2 * DAY })
    const { status, sent } = await live({ Production: statuses('Production') })
    expect([status, sent]).toEqual([200, [`Production /inApps/v1/subscriptions/${HELD}`]])
    expect(await stateOf(userId)).toBe('paying')
    expect(s.rows()[0]).toMatchObject({ expires_at: iso(NOW + 31 * DAY), environment: 'Production' })
  })

  it('never falls back to the other environment, so a tester’s purchase cannot revive a production row', async () => {
    held({ expires: NOW - 2 * DAY })
    const before = everything()
    const { status, sent } = await live({ Sandbox: statuses('Sandbox') })
    expect([status, sent]).toEqual([503, [`Production /inApps/v1/subscriptions/${HELD}`]])
    expect(everything()).toEqual(before)
  })
})
