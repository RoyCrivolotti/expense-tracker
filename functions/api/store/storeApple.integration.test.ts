// @vitest-environment node
/**
 * The live store routes, as a deployment builds them, with the real Apple client talking to a stand-in for Apple's
 * two hosts. The stand-in answers in Apple's shape, every payload signed in the test with a key made in the test, so
 * these tests read Apple's answers through the client's own reader: the sandbox rule, the free month and the tag's
 * case are checked where a deployment meets them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APPLE_HOSTS } from '#functions/_shared/apple/appleClient.ts'
import type { AppleEnvironment } from '#functions/_shared/apple/appleStoreApi.ts'
import type { Env } from '#functions/_shared/env.ts'
import {
  TEST_APPLE,
  signedLikeApple,
  testAppleKey,
  testRenewalPayload,
  testTransactionPayload,
  type TestTransactionFields,
} from '#functions/_shared/testing/appleTesting.ts'
import { invokeAsSession } from '#functions/_shared/testing/invokeAsSession.ts'
import {
  STORE_PATHS,
  createStoreWorld,
  withoutSettings,
  type StoreWorld,
} from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as claim } from './apple/transactions'
import { onRequestPost as refresh } from './apple/refresh'
import { onRequestPost as token } from './token'

const DAY = 86_400_000
/** The last minute of a leap day, so nothing depends on today's date. */
const NOW = Date.UTC(2028, 1, 29, 23, 59, 0)

interface WirePurchase {
  environment: AppleEnvironment
  transaction: TestTransactionFields & { transactionId: string; originalTransactionId: string }
  status: number
}

interface Sent {
  host: string
  method: string
  path: string
  body: unknown
}

/** Apple's two hosts, holding `purchases`, recording every request, and refusing any other address. */
function standInApple(purchases: WirePurchase[]) {
  const sent: Sent[] = []
  const answered: string[] = []
  const history: string[] = []
  const answer = (
    value: unknown,
    status = 200,
  ) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  const fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    const environment = (Object.keys(APPLE_HOSTS) as AppleEnvironment[]).find((e) => APPLE_HOSTS[e] === url.origin)
    if (environment === undefined) throw new Error('the stand-in answers only Apple’s hosts')
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    sent.push({ host: environment, method: init?.method ?? 'GET', path: url.pathname + url.search, body })
    if (url.pathname.startsWith('/inApps/v2/history/')) {
      return answer({ environment, bundleId: TEST_APPLE.bundleId, signedTransactions: history, hasMore: false })
    }
    const [, kind, id, stamp] = /^\/inApps\/v1\/(transactions|subscriptions)\/(\d+)(\/appAccountToken)?$/.exec(
      url.pathname,
    ) ?? [null, null, null, null]
    const found = purchases.find(
      (p) =>
        p.environment === environment &&
        (p.transaction.transactionId === id || p.transaction.originalTransactionId === id),
    )
    if (kind === null || found === undefined) return answer({ errorCode: 4040010, errorMessage: 'not found' }, 404)
    if (stamp) {
      found.transaction.appAccountToken = (body as { appAccountToken: string }).appAccountToken
      return new Response(null, { status: 200 })
    }
    const signedTransactionInfo = await signedLikeApple(
      testTransactionPayload({ ...found.transaction, environment, signedDate: Date.now() }),
    )
    answered.push(signedTransactionInfo)
    if (kind === 'transactions') return answer({ signedTransactionInfo })
    const signedRenewalInfo = await signedLikeApple(
      testRenewalPayload({
        originalTransactionId: found.transaction.originalTransactionId,
        environment,
        signedDate: Date.now(),
      }),
    )
    answered.push(signedRenewalInfo)
    return answer({
      environment,
      bundleId: TEST_APPLE.bundleId,
      ...(environment === 'Production' ? { appAppleId: TEST_APPLE.appAppleId } : {}),
      data: [
        {
          subscriptionGroupIdentifier: '20000001',
          lastTransactions: [
            {
              originalTransactionId: found.transaction.originalTransactionId,
              status: found.status,
              signedTransactionInfo,
              signedRenewalInfo,
            },
          ],
        },
      ],
    })
  }
  return { fetch, sent, answered, history }
}

let s: StoreWorld
let env: Env
let apple: ReturnType<typeof standInApple>
let purchases: WirePurchase[]
const logged: string[] = []

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  logged.length = 0
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
  }
  purchases = []
  apple = standInApple(purchases)
  vi.stubGlobal('fetch', apple.fetch)
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  env = {
    ...s.env,
    APPLE_IAP_KEY_ID: TEST_APPLE.keyId,
    APPLE_IAP_ISSUER_ID: TEST_APPLE.issuerId,
    APPLE_IAP_PRIVATE_KEY: (await testAppleKey()).pem,
    APPLE_APP_APPLE_ID: String(TEST_APPLE.appAppleId),
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function signedIn() {
  const id = s.addUser()
  return { id, token: await s.signIn(id) }
}

const post = (
  handler: typeof claim,
  path: string,
  sessionToken: string,
  body?: unknown,
) =>
  invokeAsSession(handler, env, {
    path,
    method: 'POST',
    token: sessionToken,
    ...(body === undefined ? {} : { body }),
  })

const claimOf = (
  sessionToken: string,
  transactionId: string,
) => post(claim, STORE_PATHS.claim, sessionToken, { transactionId })

const tagOf = async (sessionToken: string) =>
  (await (await post(token, STORE_PATHS.token, sessionToken)).json<{ token: string }>()).token

function purchase(
  environment: AppleEnvironment,
  fields: TestTransactionFields = {},
  status = 1,
): WirePurchase {
  const id = String(3_000_000_000_000_000 + purchases.length * 10)
  const made: WirePurchase = {
    environment,
    transaction: {
      transactionId: id,
      originalTransactionId: id,
      purchaseDate: NOW - DAY,
      expiresDate: NOW + 29 * DAY,
      ...fields,
    },
    status,
  }
  // The test helper puts a tag on by default; a purchase here carries one only when the test gives it.
  if (!('appAccountToken' in fields)) delete (made.transaction as { appAccountToken?: string }).appAccountToken
  purchases.push(made)
  return made
}

describe('the sandbox, through the real client', () => {
  it('while the setting is off, a sandbox purchase is a 404 and the sandbox host is never asked', async () => {
    const caller = await signedIn()
    const bought = purchase('Sandbox')
    const response = await claimOf(caller.token, bought.transaction.transactionId)
    expect(response.status).toBe(404)
    expect(apple.sent.map((r) => r.host)).toEqual(['Production'])
    expect(s.rows()).toEqual([])
  })

  it('while it is on, the same purchase is stored as Sandbox, asked of the sandbox host', async () => {
    env = { ...env, APPLE_ACCEPT_SANDBOX: '1' }
    const caller = await signedIn()
    const bought = purchase('Sandbox')
    expect((await claimOf(caller.token, bought.transaction.transactionId)).status).toBe(200)
    expect(s.rows()[0]).toMatchObject({ environment: 'Sandbox', user_id: caller.id })
    expect(apple.sent.map((r) => `${r.method} ${r.host}`)).toEqual([
      'GET Production',
      'GET Sandbox',
      'GET Sandbox',
      'PUT Sandbox',
    ])
  })

  it('a refresh asks about a Sandbox row only while the setting is on', async () => {
    env = { ...env, APPLE_ACCEPT_SANDBOX: '1' }
    const caller = await signedIn()
    const bought = purchase('Sandbox')
    await claimOf(caller.token, bought.transaction.transactionId)
    env = withoutSettings(env, 'APPLE_ACCEPT_SANDBOX')
    vi.setSystemTime(NOW + DAY)
    apple.sent.length = 0
    expect((await post(refresh, STORE_PATHS.refresh, caller.token)).status).toBe(200)
    expect(apple.sent).toEqual([])
    env = { ...env, APPLE_ACCEPT_SANDBOX: '1' }
    expect((await post(refresh, STORE_PATHS.refresh, caller.token)).status).toBe(200)
    expect(apple.sent.map((r) => `${r.method} ${r.host} ${r.path}`)).toEqual([
      `GET Sandbox /inApps/v1/subscriptions/${bought.transaction.originalTransactionId}`,
    ])
  })
})

describe('Apple’s offer type, through the real client', () => {
  it('a purchase in its free month is trial and stored as an introductory offer', async () => {
    const caller = await signedIn()
    const bought = purchase('Production', { offerType: 1 })
    const response = await claimOf(caller.token, bought.transaction.transactionId)
    expect((await response.json<{ entitlement: { state: string } }>()).entitlement.state).toBe('trial')
    expect(s.rows()[0]).toMatchObject({ in_intro_offer: 1 })
  })

  it('a paid renewal of it is paying', async () => {
    const caller = await signedIn()
    const bought = purchase('Production', { offerType: 1 })
    await claimOf(caller.token, bought.transaction.transactionId)
    bought.transaction.transactionId = '3000000000000001'
    delete bought.transaction.offerType
    vi.setSystemTime(NOW + 1000)
    const response = await claimOf(caller.token, '3000000000000001')
    expect((await response.json<{ entitlement: { state: string } }>()).entitlement.state).toBe('paying')
    expect(s.rows()[0]).toMatchObject({ in_intro_offer: 0 })
  })
})

describe('an offer type Apple does not document, through the real client', () => {
  it('is read as paying, and the claim goes through', async () => {
    const caller = await signedIn()
    const bought = purchase('Production', { offerType: '1' as unknown as number })
    const response = await claimOf(caller.token, bought.transaction.transactionId)
    expect(response.status).toBe(200)
    expect((await response.json<{ entitlement: { state: string } }>()).entitlement.state).toBe('paying')
    expect(s.rows()[0]).toMatchObject({ in_intro_offer: 0, user_id: caller.id })
  })
})

describe('Apple’s tag, through the real client', () => {
  it('a tag Apple sends in capitals names its person: the caller’s binds, another person’s is 409', async () => {
    const other = await signedIn()
    const caller = await signedIn()
    const theirs = purchase('Production', { appAccountToken: (await tagOf(other.token)).toUpperCase() })
    expect((await claimOf(caller.token, theirs.transaction.transactionId)).status).toBe(409)
    const mine = purchase('Production', { appAccountToken: (await tagOf(caller.token)).toUpperCase() })
    expect((await claimOf(caller.token, mine.transaction.transactionId)).status).toBe(200)
    expect(s.holderOf(mine.transaction.originalTransactionId)).toBe(caller.id)
    expect(apple.sent.filter((r) => r.method === 'PUT')).toEqual([])
  })

  it('an untagged purchase is stamped at Apple with the caller’s newest tag after it is bound', async () => {
    const caller = await signedIn()
    const bought = purchase('Production')
    expect((await claimOf(caller.token, bought.transaction.transactionId)).status).toBe(200)
    const stamp = apple.sent.at(-1)
    expect(stamp).toMatchObject({
      method: 'PUT',
      host: 'Production',
      path: `/inApps/v1/transactions/${bought.transaction.originalTransactionId}/appAccountToken`,
      body: { appAccountToken: await tagOf(caller.token) },
    })
  })
})

describe('a refund Keel has not heard of, through the real client', () => {
  it('is read from Apple’s transaction history, and the purchase made after it goes to its buyer', async () => {
    const first = await signedIn()
    const buyer = await signedIn()
    const bought = purchase('Production', { purchaseDate: NOW - 10 * DAY, expiresDate: NOW + 355 * DAY })
    const id = bought.transaction.originalTransactionId
    expect((await claimOf(first.token, bought.transaction.transactionId)).status).toBe(200)
    vi.setSystemTime(NOW + 2 * DAY)
    const refunded = { ...bought.transaction, revocationDate: NOW + DAY, signedDate: NOW + 2 * DAY }
    apple.history.push(await signedLikeApple(testTransactionPayload(refunded)))
    bought.transaction = {
      ...bought.transaction,
      transactionId: '3000000000000002',
      appAccountToken: await tagOf(buyer.token),
      purchaseDate: NOW + 2 * DAY - 1000,
      expiresDate: NOW + 32 * DAY,
    }
    apple.sent.length = 0
    expect((await claimOf(buyer.token, '3000000000000002')).status).toBe(200)
    expect(s.rows()).toHaveLength(1)
    expect(s.holderOf(id)).toBe(buyer.id)
    expect(s.clockOf(first.id)).toBe(new Date(NOW + DAY).toISOString())
    expect(apple.sent.map((r) => `${r.method} ${r.host} ${r.path}`)).toEqual([
      'GET Production /inApps/v1/transactions/3000000000000002',
      `GET Production /inApps/v2/history/${id}?productType=AUTO_RENEWABLE&endDate=${NOW + 2 * DAY - 1000}`,
      `GET Production /inApps/v1/subscriptions/${id}`,
    ])
  })
})

describe('the log, through the real client', () => {
  it('holds no signed payload, tag or session token', async () => {
    const caller = await signedIn()
    await claimOf(caller.token, purchase('Production').transaction.transactionId)
    await claimOf(caller.token, '3999999999999999')
    await post(refresh, STORE_PATHS.refresh, caller.token)
    const tag = await tagOf(caller.token)
    expect(apple.answered.length).toBeGreaterThan(0)
    expect(logged.length).toBeGreaterThan(0)
    for (const secret of [...apple.answered.flatMap((jws) => jws.split('.')), tag, caller.token]) {
      expect(logged.filter((line) => line.includes(secret))).toEqual([])
    }
  })
})
