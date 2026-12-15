// @vitest-environment node
/**
 * The store routes, through the real middleware on a session host, over the real migrations, with Apple in memory.
 * The breaking cases come first: each names what an attacker or a failure tries, and the test fails if the line that
 * stops it is taken out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppleErrorKind } from '#functions/_shared/apple/appleStoreApi.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { STORE_CLAIMS_PER_MINUTE } from '#functions/_shared/auth/rateCounter.ts'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import {
  createStoreWorld,
  STORE_PATHS,
  withoutSettings,
  type StoreRoute,
  type StoreWorld,
} from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { storeRead } from '#functions/_shared/store/storeRoute.ts'
import * as claimFile from './apple/transactions'
import * as refreshFile from './apple/refresh'
import * as tokenFile from './token'

const DAY = 86_400_000
const MINUTE = 60_000
/** A month end a minute before midnight, so a date written in another format or zone would show. */
const NOW = new Date(Date.UTC(2027, 2, 31, 23, 59, 0))
const iso = (ms: number) => new Date(ms).toISOString()

let s: StoreWorld
const logged: string[] = []

beforeEach(() => {
  logged.length = 0
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg))).join(' '))
    })
  }
  s = newWorld()
})

function newWorld(): StoreWorld {
  const sqlite = migratedDatabase()
  return createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
}

afterEach(() => {
  vi.restoreAllMocks()
})

async function person(options: { free?: string; notEntitledSince?: string } = {}) {
  const id = s.addUser(options)
  return { id, token: await s.signIn(id) }
}

/** A row Keel already holds, written as the tables hold it. */
function storedRow(fields: {
  id: string
  userId: number | null
  status?: number
  expires?: string | null
  signed?: string
  environment?: 'Production' | 'Sandbox'
  checked?: string
  autoRenew?: number
}) {
  s.sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
       VALUES (?, ?, ?, 'test_monthly', ?, ?, ?, 0, ?, ?, '2027-01-01T00:00:00.000Z')`,
    )
    .run(
      fields.id,
      fields.userId,
      fields.environment ?? 'Production',
      fields.status ?? 1,
      fields.expires === undefined ? iso(NOW.getTime() + 10 * DAY) : fields.expires,
      fields.autoRenew ?? 1,
      fields.signed ?? iso(NOW.getTime() - 20 * DAY),
      fields.checked ?? iso(NOW.getTime() - DAY),
    )
}

const statusOf = async (response: Response) =>
  `${response.status} ${(await response.clone().json<{ code?: string }>()).code ?? ''}`.trim()
const entitlementOf = async (response: Response) =>
  (await response.json<{ entitlement: { state: string; entitled: boolean } }>()).entitlement
const appleCalls = () => s.apple.calls.map((c) => c.call)
const writes = () => s.world.log.filter((sql) => !/^\s*SELECT/i.test(sql) && !/^UPDATE sessions/.test(sql))
const storeWrites = () => writes().filter((sql) => /apple_subscriptions|store_tokens/.test(sql))
const table = (name: string) => s.sqlite.prepare(`SELECT * FROM ${name}`).all()

describe('breaking cases: the store is off, or the address is not a session host', () => {
  it('answers 404 on all three routes and their GETs with the settings unset, before anything is read', async () => {
    const caller = await person()
    const selling = s.env
    for (const env of [
      withoutSettings(selling, 'APPLE_BUNDLE_ID', 'APPLE_PRODUCT_IDS'),
      withoutSettings(selling, 'APPLE_PRODUCT_IDS'),
      { ...selling, APPLE_BUNDLE_ID: ' ', APPLE_PRODUCT_IDS: 'test_monthly' },
      { ...selling, APPLE_PRODUCT_IDS: ' , ' },
    ]) {
      s.env = env
      for (const route of ['token', 'claim', 'refresh'] as const) {
        s.world.clearLog()
        for (const method of ['POST', 'GET']) {
          const response = await s.call(
            route,
            caller.token,
            method === 'GET' ? { method } : { body: { transactionId: '1' } },
          )
          expect(response.status, `${method} ${route}`).toBe(404)
        }
        expect(writes(), route).toEqual([])
      }
    }
    expect(appleCalls()).toEqual([])
  })

  it('answers 404 to a claim and a refresh when the key settings are missing, so no client is built', async () => {
    const caller = await person()
    s.appleFor = null
    for (const route of ['claim', 'refresh'] as const) {
      expect((await s.call(route, caller.token, { body: { transactionId: '1' } })).status).toBe(404)
    }
    expect(table('sign_in_attempts')).toEqual([])
  })

  it('the live routes, with the settings set and no key, are a 404 and send nothing anywhere', async () => {
    const caller = await person()
    const sent = vi.fn(() => Promise.resolve(new Response('{}')))
    vi.stubGlobal('fetch', sent)
    try {
      const live = await import('./apple/transactions')
      const response = await (
        await import('#functions/_shared/testing/invokeAsSession.ts')
      ).invokeAsSession(live.onRequestPost, s.env, {
        path: STORE_PATHS.claim,
        method: 'POST',
        token: caller.token,
        body: { transactionId: '1' },
      })
      expect(response.status).toBe(404)
      expect(sent).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('with SESSION_HOSTS unset, every store route is a 404 to the owner at today’s address and asks nothing', async () => {
    const accessEnv = withoutSettings(s.env, 'SESSION_HOSTS')
    for (const route of ['token', 'claim', 'refresh'] as const) {
      s.world.clearLog()
      const response = await invokeExpenseApiRoute({
        handler: s.handlers[route],
        repo: createD1ExpenseRepository(accessEnv),
        env: accessEnv,
        url: `https://expenses.test${STORE_PATHS[route]}`,
        method: 'POST',
        body: { transactionId: '1' },
        email: OWNER,
      })
      expect(response.status, route).toBe(404)
      expect(s.world.log, route).toEqual([])
    }
    expect(appleCalls()).toEqual([])
  })
})

describe('breaking cases: the token route', () => {
  it('GET /api/store/token is 405 and makes no tag', async () => {
    for (const route of [tokenFile, claimFile, refreshFile]) expect(route.onRequestGet).toBe(storeRead)
    const caller = await person()
    const response = await s.call('token', caller.token, { method: 'GET' })
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
    expect(table('store_tokens')).toEqual([])
  })

  it('gives each person their own random lowercase UUID, the same one each time, never derived from their number', async () => {
    const ana = await person()
    const ben = await person()
    const anaTag = await s.tagOf(ana.token)
    expect(anaTag).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(await s.tagOf(ana.token)).toBe(anaTag)
    const benTag = await s.tagOf(ben.token)
    expect(benTag).not.toBe(anaTag)
    expect(table('store_tokens')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ token: anaTag, user_id: ana.id, created_at: iso(NOW.getTime()) }),
        expect.objectContaining({ token: benTag, user_id: ben.id }),
      ]),
    )
    // The same person number in another database gets another tag.
    const other = newWorld()
    const again = other.addUser()
    expect(again).toBe(ana.id)
    const otherTag = (await (await other.call('token', await other.signIn(again))).json<{ token: string }>()).token
    expect(otherTag).not.toBe(anaTag)
  })

  it('returns the newest tag when the person holds several, as after a link brought an older one', async () => {
    const caller = await person()
    s.sqlite
      .prepare('INSERT INTO store_tokens (token, user_id, created_at) VALUES (?, ?, ?), (?, ?, ?)')
      .run(
        ['00000000', '0000', '4000', '8000', '00000000000a'].join('-'),
        caller.id,
        '2027-02-01T00:00:00.000Z',
        ['00000000', '0000', '4000', '8000', '00000000000b'].join('-'),
        caller.id,
        '2027-03-01T00:00:00.000Z',
      )
    expect(await s.tagOf(caller.token)).toBe(['00000000', '0000', '4000', '8000', '00000000000b'].join('-'))
    expect(table('store_tokens')).toHaveLength(2)
  })

  it('two first asks at once make one tag', async () => {
    const caller = await person()
    const [a, b] = await Promise.all([s.tagOf(caller.token), s.tagOf(caller.token)])
    expect(a).toBe(b)
    expect(table('store_tokens')).toHaveLength(1)
  })
})

describe('breaking cases: a claim is counted, and its body is a transaction id and nothing else', () => {
  it(`the ${STORE_CLAIMS_PER_MINUTE + 1}st claim in a minute is 429, makes no Apple call and writes nothing but the counter`, async () => {
    const caller = await person()
    for (let i = 0; i < STORE_CLAIMS_PER_MINUTE; i += 1) await s.claim(caller.token, String(5_000_000 + i))
    const asked = s.apple.calls.length
    s.world.clearLog()
    const refused = await s.claim(caller.token, '5000000')
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('60')
    expect(s.apple.calls).toHaveLength(asked)
    expect(writes().filter((sql) => !/sign_in_attempts/.test(sql))).toEqual([])
    // A refresh counts in the same lane.
    expect((await s.call('refresh', caller.token)).status).toBe(429)
    s.now = new Date(NOW.getTime() + MINUTE)
    expect((await s.call('refresh', caller.token)).status).toBe(200)
  })

  it('each malformed body is 400 with no Apple call and nothing stored', async () => {
    const caller = await person()
    const bodies: [string, { body?: unknown; rawBody?: BodyInit; headers?: Record<string, string> }][] = [
      ['a path', { body: { transactionId: '../subscriptions/1' } }],
      ['10 KB of digits', { body: { transactionId: '1'.repeat(10_000) } }],
      ['65 digits', { body: { transactionId: '1'.repeat(65) } }],
      ['an empty id', { body: { transactionId: '' } }],
      ['a number', { body: { transactionId: 2000000000000001 } }],
      ['an array', { body: ['2000000000000001'] }],
      ['an extra field', { body: { transactionId: '2000000000000001', appAccountToken: 'x' } }],
      ['no id', { body: {} }],
      ['a string', { body: '2000000000000001' }],
      ['null', { rawBody: 'null', headers: { 'content-type': 'application/json' } }],
      ['not JSON', { rawBody: '{transactionId:1}', headers: { 'content-type': 'application/json' } }],
      ['digits with a sign', { body: { transactionId: '+2000000000000001' } }],
    ]
    for (const [name, body] of bodies) {
      expect((await s.call('claim', caller.token, body)).status, name).toBe(400)
    }
    expect(s.apple.calls).toEqual([])
    expect(storeWrites()).toEqual([])
  })
})

describe('breaking cases: what Apple answers', () => {
  it('a transaction Apple does not know is 404 and stores nothing', async () => {
    const caller = await person()
    const response = await s.claim(caller.token, '2000000000000099')
    expect(await statusOf(response)).toBe('404 not_found')
    expect(s.rows()).toEqual([])
    expect(storeWrites()).toEqual([])
  })

  it.each<AppleErrorKind>([
    'unavailable',
    'timeout',
    'rate_limited',
    'rejected',
    'malformed',
    'mismatch',
    'unauthorized',
  ])('Apple failing with %s is 503 and stores nothing', async (kind) => {
    const caller = await person()
    const id = s.apple.addPurchase().transaction.transactionId
    s.apple.failNext('getTransactionInfo', kind)
    expect(await statusOf(await s.claim(caller.token, id))).toBe('503 try_again')
    expect(s.rows()).toEqual([])
    expect(storeWrites()).toEqual([])
  })

  it('each foreign field is 422 with its code and stores nothing', async () => {
    const caller = await person()
    const cases: [string, Parameters<typeof s.apple.addPurchase>[0]][] = [
      ['other_app', { bundleId: 'com.example.other' }],
      ['other_product', { productId: 'test_lifetime' }],
      ['not_purchased', { inAppOwnershipType: 'FAMILY_SHARED' }],
      ['sandbox_off', { environment: 'Sandbox' }],
    ]
    for (const [code, fields] of cases) {
      const id = s.apple.addPurchase(fields).transaction.transactionId
      expect(await statusOf(await s.claim(caller.token, id)), code).toBe(`422 ${code}`)
    }
    expect(s.rows()).toEqual([])
    expect(storeWrites()).toEqual([])
  })

  it('with the sandbox accepted, a sandbox purchase is stored as one', async () => {
    s.env = { ...s.env, APPLE_ACCEPT_SANDBOX: '1' }
    const caller = await person()
    const id = s.apple.addPurchase({ environment: 'Sandbox' }).transaction.transactionId
    expect((await s.claim(caller.token, id)).status).toBe(200)
    expect(s.rows()[0]).toMatchObject({ environment: 'Sandbox', user_id: caller.id })
    expect(s.apple.calls.filter((c) => c.call === 'getAllSubscriptionStatuses')[0]?.environment).toBe('Sandbox')
  })
})

describe('breaking cases: who a purchase is bound to', () => {
  it('an untagged purchase binds to whoever claims it, and is stamped with their newest tag', async () => {
    const caller = await person()
    const purchase = s.apple.addPurchase()
    const response = await s.claim(caller.token, purchase.transaction.transactionId)
    expect(response.status).toBe(200)
    expect(await entitlementOf(response)).toMatchObject({ state: 'paying', entitled: true })
    expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(caller.id)
    const tag = await s.tagOf(caller.token)
    expect(purchase.transaction.appAccountToken).toBe(tag)
    expect(s.apple.calls.at(-1)).toMatchObject({ call: 'setAppAccountToken', environment: 'Production' })
  })

  it('another person’s tag is 409 bound_elsewhere: nothing stored, nothing stamped, Apple asked once', async () => {
    const owner = await person()
    const caller = await person()
    const purchase = s.apple.addPurchase({ appAccountToken: await s.tagOf(owner.token) })
    s.world.clearLog()
    expect(await statusOf(await s.claim(caller.token, purchase.transaction.transactionId))).toBe('409 bound_elsewhere')
    expect(s.rows()).toEqual([])
    expect(storeWrites()).toEqual([])
    expect(appleCalls()).toEqual(['getTransactionInfo'])
  })

  it('reads Apple’s tag in any case: another person’s tag in capitals is still theirs, the caller’s binds', async () => {
    const owner = await person()
    const caller = await person()
    const ownerTag = (await s.tagOf(owner.token)).toUpperCase()
    const theirs = s.apple.addPurchase({ appAccountToken: ownerTag })
    expect(await statusOf(await s.claim(caller.token, theirs.transaction.transactionId))).toBe('409 bound_elsewhere')
    const mine = s.apple.addPurchase({ appAccountToken: (await s.tagOf(caller.token)).toUpperCase() })
    expect((await s.claim(caller.token, mine.transaction.transactionId)).status).toBe(200)
    expect(s.holderOf(mine.transaction.originalTransactionId)).toBe(caller.id)
    // Already the caller's tag: no stamp is sent.
    expect(appleCalls().filter((c) => c === 'setAppAccountToken')).toEqual([])
  })

  it('a tag in no row of store_tokens binds as untagged', async () => {
    const caller = await person()
    const purchase = s.apple.addPurchase({
      appAccountToken: ['00000000', '0000', '4000', '8000', '0000000000ff'].join('-'),
    })
    expect((await s.claim(caller.token, purchase.transaction.transactionId)).status).toBe(200)
    expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(caller.id)
  })

  it('the tag of a removed person binds as untagged', async () => {
    const gone = s.addUser()
    const caller = await person()
    const tag = ['00000000', '0000', '4000', '8000', '0000000000ee'].join('-')
    s.sqlite.prepare("INSERT INTO store_tokens VALUES (?, ?, '2027-01-02T00:00:00.000Z')").run(tag, gone)
    s.sqlite.prepare('DELETE FROM users WHERE id = ?').run(gone)
    const purchase = s.apple.addPurchase({ appAccountToken: tag })
    expect((await s.claim(caller.token, purchase.transaction.transactionId)).status).toBe(200)
    expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(caller.id)
  })

  it('a stored row with no person, or naming a person who is gone, binds to the caller', async () => {
    const caller = await person()
    const gone = s.addUser()
    s.sqlite.prepare('DELETE FROM users WHERE id = ?').run(gone)
    for (const [id, holder] of [
      ['2000000000000101', null],
      ['2000000000000102', gone],
    ] as const) {
      storedRow({ id, userId: holder, status: 2, expires: iso(NOW.getTime() - 5 * DAY) })
      s.apple.addPurchase({ originalTransactionId: id, transactionId: id })
      expect((await s.claim(caller.token, id)).status, String(holder)).toBe(200)
      expect(s.holderOf(id)).toBe(caller.id)
    }
  })

  it('another existing person’s row is 409, active or lapsed, for an untagged claim', async () => {
    const owner = await person()
    const caller = await person()
    for (const [id, status, expires] of [
      ['2000000000000201', 1, iso(NOW.getTime() + 5 * DAY)],
      ['2000000000000202', 2, iso(NOW.getTime() - 5 * DAY)],
    ] as const) {
      storedRow({ id, userId: owner.id, status, expires })
      s.apple.addPurchase({ originalTransactionId: id, transactionId: id })
      expect(await statusOf(await s.claim(caller.token, id)), id).toBe('409 bound_elsewhere')
      expect(s.holderOf(id)).toBe(owner.id)
    }
    expect(appleCalls().filter((c) => c === 'setAppAccountToken')).toEqual([])
  })

  it('a row already the caller’s binds nothing and is brought up to date', async () => {
    const caller = await person()
    storedRow({ id: '2000000000000301', userId: caller.id, status: 2, expires: iso(NOW.getTime() - DAY) })
    s.apple.addPurchase({ originalTransactionId: '2000000000000301', transactionId: '2000000000000302' })
    s.world.clearLog()
    const response = await s.claim(caller.token, '2000000000000302')
    expect(await entitlementOf(response)).toMatchObject({ state: 'paying' })
    expect(s.world.log.filter((sql) => /SET user_id = excluded.user_id/.test(sql))).toEqual([])
    expect(appleCalls()).toEqual(['getTransactionInfo', 'getAllSubscriptionStatuses'])
  })
})

describe('breaking cases: two claims, or a claim and a removal, at once', () => {
  it('two people claiming one untagged purchase at once: one 200, one 409, and the loser’s clock still runs', async () => {
    const ana = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
    const ben = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
    const id = s.apple.addPurchase().transaction.transactionId
    const answers = await Promise.all([s.claim(ana.token, id), s.claim(ben.token, id)])
    const statuses = answers.map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409])
    const winner = answers[0]?.status === 200 ? ana : ben
    const loser = winner === ana ? ben : ana
    expect(s.holderOf(id)).toBe(winner.id)
    expect(s.clockOf(winner.id)).toBeNull()
    expect(s.clockOf(loser.id)).not.toBeNull()
    expect(appleCalls().filter((c) => c === 'setAppAccountToken')).toHaveLength(1)
  })

  it('another person binding between the read and the bind: the bind changes nothing and the claim is 409', async () => {
    const other = await person()
    const caller = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
    const id = s.apple.addPurchase().transaction.transactionId
    s.world.intercept((sql) => {
      if (!/SET user_id = excluded.user_id/.test(sql)) return
      s.world.intercept(() => undefined)
      storedRow({ id, userId: other.id })
    })
    expect(await statusOf(await s.claim(caller.token, id))).toBe('409 bound_elsewhere')
    expect(s.holderOf(id)).toBe(other.id)
    expect(s.clockOf(caller.id)).not.toBeNull()
  })

  it('a claim racing the caller’s removal: removed first, the insert is refused and nothing is stored', async () => {
    const caller = await person()
    const id = s.apple.addPurchase().transaction.transactionId
    s.world.intercept((sql) => {
      if (!/SET user_id = excluded.user_id/.test(sql)) return
      s.world.intercept(() => undefined)
      s.sqlite.exec(`PRAGMA foreign_keys = OFF; DELETE FROM users WHERE id = ${caller.id}; PRAGMA foreign_keys = ON`)
    })
    expect(await statusOf(await s.claim(caller.token, id))).toBe('409 bound_elsewhere')
    expect(s.rows()).toEqual([])
  })

  it('a claim racing the caller’s removal: removed just after the bind, the row is left unbound for the next claimer', async () => {
    const caller = await person()
    const next = await person()
    const id = s.apple.addPurchase().transaction.transactionId
    s.world.intercept((sql) => {
      if (!/^SELECT user_id, apple_signed_at FROM apple_subscriptions/.test(sql)) return
      s.world.intercept(() => undefined)
      s.sqlite.exec(`UPDATE apple_subscriptions SET user_id = NULL WHERE user_id = ${caller.id}`)
      s.sqlite.exec(`PRAGMA foreign_keys = OFF; DELETE FROM users WHERE id = ${caller.id}; PRAGMA foreign_keys = ON`)
    })
    expect(await statusOf(await s.claim(caller.token, id))).toBe('409 bound_elsewhere')
    expect(s.holderOf(id)).toBeNull()
    expect((await s.claim(next.token, id)).status).toBe(200)
    expect(s.holderOf(id)).toBe(next.id)
  })

  it('binds and sets the clock in one batch: when the clock cannot be written, nothing is bound', async () => {
    const caller = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
    const id = s.apple.addPurchase().transaction.transactionId
    s.sqlite.exec(
      `CREATE TRIGGER clock_fails BEFORE UPDATE OF not_entitled_since ON users BEGIN SELECT RAISE(ABORT, 'no clock'); END`,
    )
    expect((await s.claim(caller.token, id)).status).toBe(500)
    expect(s.rows()).toEqual([])
    s.sqlite.exec('DROP TRIGGER clock_fails')
    expect((await s.claim(caller.token, id)).status).toBe(200)
    expect(s.clockOf(caller.id)).toBeNull()
  })
})

describe('breaking cases: the same Apple account subscribing again from another sign-in', () => {
  const ID = '2000000000000401'
  const ENDED = NOW.getTime() - 3 * DAY

  async function lapsedElsewhere() {
    const first = await person()
    const caller = await person({ notEntitledSince: iso(ENDED) })
    storedRow({ id: ID, userId: first.id, status: 2, expires: iso(ENDED), signed: iso(ENDED) })
    return { first, caller }
  }

  it('a kept id moves a lapsed row to the sign-in that paid again', async () => {
    const { first, caller } = await lapsedElsewhere()
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000402',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED + DAY,
    })
    const response = await s.claim(caller.token, '2000000000000402')
    expect(await entitlementOf(response)).toMatchObject({ state: 'paying', entitled: true })
    expect(s.holderOf(ID)).toBe(caller.id)
    expect(s.clockOf(caller.id)).toBeNull()
    // The first sign-in's access ended when the row did, and its clock says so.
    expect(s.clockOf(first.id)).toBe(iso(ENDED))
  })

  it('the first sign-in’s empty clock starts at the moved row’s end, in the move’s batch, so it keeps its 90 days', async () => {
    // Paying until it cancelled, so its clock was cleared; the period ended two days ago and nothing has written
    // Apple's answer since.
    const first = await person()
    const caller = await person({ notEntitledSince: iso(NOW.getTime() - 10 * DAY) })
    const ended = NOW.getTime() - 2 * DAY
    storedRow({ id: ID, userId: first.id, status: 1, expires: iso(ended), signed: iso(ended - 25 * DAY), autoRenew: 0 })
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000405',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ended + DAY,
    })
    s.world.clearLog()
    expect((await s.claim(caller.token, '2000000000000405')).status).toBe(200)
    expect(s.holderOf(ID)).toBe(caller.id)
    expect(s.clockOf(first.id)).toBe(iso(ended))
    expect((await getEntitlement(s.env.DB, first.id, NOW)).removeAfter).toBe(iso(ended + 90 * DAY))
  })

  it('moves the row and sets the first sign-in’s clock in one batch: when that clock cannot be written, nothing moves', async () => {
    const { first, caller } = await lapsedElsewhere()
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000407',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED + DAY,
    })
    s.sqlite.exec(
      `CREATE TRIGGER first_clock_fails BEFORE UPDATE OF not_entitled_since ON users WHEN OLD.id = ${first.id}
       BEGIN SELECT RAISE(ABORT, 'no clock'); END`,
    )
    expect((await s.claim(caller.token, '2000000000000407')).status).toBe(500)
    expect(s.holderOf(ID)).toBe(first.id)
    expect(s.clockOf(first.id)).toBeNull()
  })

  it('a first sign-in whose clock already runs keeps it', async () => {
    const since = iso(NOW.getTime() - 40 * DAY)
    const first = await person({ notEntitledSince: since })
    const caller = await person()
    storedRow({ id: ID, userId: first.id, status: 2, expires: iso(ENDED), signed: iso(ENDED) })
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000406',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED + DAY,
    })
    expect((await s.claim(caller.token, '2000000000000406')).status).toBe(200)
    expect(s.clockOf(first.id)).toBe(since)
  })

  it('a new id binds normally and the lapsed row stays with the first sign-in', async () => {
    const { first, caller } = await lapsedElsewhere()
    const fresh = s.apple.addPurchase({ appAccountToken: await s.tagOf(caller.token) })
    expect((await s.claim(caller.token, fresh.transaction.transactionId)).status).toBe(200)
    expect(s.holderOf(fresh.transaction.originalTransactionId)).toBe(caller.id)
    expect(s.holderOf(ID)).toBe(first.id)
  })

  it('an active row never moves, even with the caller’s tag', async () => {
    const first = await person()
    const caller = await person()
    storedRow({ id: ID, userId: first.id, status: 1, expires: iso(NOW.getTime() + DAY) })
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000402',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: NOW.getTime() + 2 * DAY,
    })
    expect(await statusOf(await s.claim(caller.token, '2000000000000402'))).toBe('409 bound_elsewhere')
    expect(s.holderOf(ID)).toBe(first.id)
  })

  it('a move without the caller’s tag, or with a purchase dated before the stored end, is 409', async () => {
    const { first, caller } = await lapsedElsewhere()
    s.apple.addPurchase({ originalTransactionId: ID, transactionId: '2000000000000402', purchaseDate: ENDED + DAY })
    expect(await statusOf(await s.claim(caller.token, '2000000000000402'))).toBe('409 bound_elsewhere')
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000403',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED - 1,
    })
    expect(await statusOf(await s.claim(caller.token, '2000000000000403'))).toBe('409 bound_elsewhere')
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000404',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED,
    })
    expect(await statusOf(await s.claim(caller.token, '2000000000000404'))).toBe('409 bound_elsewhere')
    expect(s.holderOf(ID)).toBe(first.id)
  })

  it('a renewal written between the read and the move makes it 409', async () => {
    const { first, caller } = await lapsedElsewhere()
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000402',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED + DAY,
    })
    s.world.intercept((sql) => {
      if (!/SET user_id = excluded.user_id/.test(sql)) return
      s.world.intercept(() => undefined)
      s.sqlite
        .prepare(
          `UPDATE apple_subscriptions SET status = 1, expires_at = ?, apple_signed_at = ? WHERE original_transaction_id = ?`,
        )
        .run(iso(NOW.getTime() + 20 * DAY), iso(NOW.getTime() - MINUTE), ID)
    })
    expect(await statusOf(await s.claim(caller.token, '2000000000000402'))).toBe('409 bound_elsewhere')
    expect(s.holderOf(ID)).toBe(first.id)
    expect(s.rows()[0]).toMatchObject({ status: 1, user_id: first.id })
    // Renewed, the first sign-in is entitled: the clock the move's batch set for it is taken back.
    expect(s.clockOf(first.id)).toBeNull()
  })

  it.each([
    [
      'a newer answer with the same expiry (Apple’s grace period began)',
      'status = 4, grace_expires_at = ?2, apple_signed_at = ?2',
    ],
    ['the same answer date with another expiry', 'expires_at = ?2'],
  ])('a row changed between the read and the move by %s does not move', async (_name, change) => {
    const { first, caller } = await lapsedElsewhere()
    s.apple.addPurchase({
      originalTransactionId: ID,
      transactionId: '2000000000000402',
      appAccountToken: await s.tagOf(caller.token),
      purchaseDate: ENDED + DAY,
    })
    s.world.intercept((sql) => {
      if (!/SET user_id = excluded.user_id/.test(sql)) return
      s.world.intercept(() => undefined)
      s.sqlite
        .prepare(`UPDATE apple_subscriptions SET ${change} WHERE original_transaction_id = ?1`)
        .run(ID, iso(NOW.getTime() + 5 * DAY))
    })
    expect(await statusOf(await s.claim(caller.token, '2000000000000402'))).toBe('409 bound_elsewhere')
    expect(s.holderOf(ID)).toBe(first.id)
  })
})

describe('breaking cases: Apple’s full answer, the free month and the stamp', () => {
  it('a purchase in its free month is trial, and a paid renewal is paying', async () => {
    const caller = await person()
    const trial = s.apple.addPurchase({ offerType: 1 })
    expect(await entitlementOf(await s.claim(caller.token, trial.transaction.transactionId))).toMatchObject({
      state: 'trial',
      entitled: true,
    })
    expect(s.rows()[0]).toMatchObject({ in_intro_offer: 1 })
    trial.transaction = { ...trial.transaction, transactionId: '2000000000000502', offerType: null }
    s.now = new Date(NOW.getTime() + MINUTE)
    expect(await entitlementOf(await s.claim(caller.token, '2000000000000502'))).toMatchObject({ state: 'paying' })
    expect(s.rows()[0]).toMatchObject({ in_intro_offer: 0 })
  })

  it('another kind of offer is paying, not trial', async () => {
    const caller = await person()
    const code = s.apple.addPurchase({ offerType: 3 })
    expect(await entitlementOf(await s.claim(caller.token, code.transaction.transactionId))).toMatchObject({
      state: 'paying',
    })
  })

  it('when Apple’s full answer cannot be had, the binding stands and the row holds what the transaction said', async () => {
    for (const kind of ['unavailable', 'not_found', 'rejected'] as const) {
      const caller = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
      const purchase = s.apple.addPurchase({ offerType: 1 })
      s.apple.failNext('getAllSubscriptionStatuses', kind)
      const response = await s.claim(caller.token, purchase.transaction.transactionId)
      expect(await entitlementOf(response), kind).toMatchObject({ state: 'trial', entitled: true })
      expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(caller.id)
      expect(s.clockOf(caller.id)).toBeNull()
    }
  })

  it('a row left by a removed person and bound again holds the claimed transaction when the full answer fails', async () => {
    const caller = await person({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
    const id = '2000000000000551'
    storedRow({ id, userId: null, status: 2, expires: iso(NOW.getTime() - 40 * DAY) })
    s.apple.addPurchase({ originalTransactionId: id, transactionId: '2000000000000552' })
    s.apple.failNext('getAllSubscriptionStatuses', 'unavailable')
    expect(await entitlementOf(await s.claim(caller.token, '2000000000000552'))).toMatchObject({ state: 'paying' })
    expect(s.rows()[0]).toMatchObject({ user_id: caller.id, status: 1, apple_signed_at: iso(NOW.getTime()) })
    expect(s.clockOf(caller.id)).toBeNull()
  })

  it('a subscription taken from the caller between the bind and the full answer is 409, and is not stamped', async () => {
    const caller = await person()
    const other = await person()
    const purchase = s.apple.addPurchase()
    const statuses = s.apple.getAllSubscriptionStatuses.bind(s.apple)
    vi.spyOn(s.apple, 'getAllSubscriptionStatuses').mockImplementation((...args) => {
      s.sqlite.exec(`UPDATE apple_subscriptions SET user_id = ${other.id}`)
      return statuses(...args)
    })
    expect(await statusOf(await s.claim(caller.token, purchase.transaction.transactionId))).toBe('409 bound_elsewhere')
    expect(appleCalls().filter((c) => c === 'setAppAccountToken')).toEqual([])
  })

  it('the stamp uses the caller’s newest tag, is sent only after the bind, and its failure leaves the binding', async () => {
    const caller = await person()
    s.sqlite
      .prepare("INSERT INTO store_tokens VALUES (?, ?, '2027-02-01T00:00:00.000Z'), (?, ?, '2027-03-01T00:00:00.000Z')")
      .run(
        ['00000000', '0000', '4000', '8000', '0000000000c1'].join('-'),
        caller.id,
        ['00000000', '0000', '4000', '8000', '0000000000c2'].join('-'),
        caller.id,
      )
    const stamped = s.apple.addPurchase()
    await s.claim(caller.token, stamped.transaction.transactionId)
    expect(stamped.transaction.appAccountToken).toBe(['00000000', '0000', '4000', '8000', '0000000000c2'].join('-'))

    const failing = s.apple.addPurchase()
    s.apple.failNext('setAppAccountToken', 'unavailable')
    const response = await s.claim(caller.token, failing.transaction.transactionId)
    expect(response.status).toBe(200)
    expect(s.holderOf(failing.transaction.originalTransactionId)).toBe(caller.id)
    expect(failing.transaction.appAccountToken).toBeNull()
    expect(logged.some((line) => /stamping .* failed \(unavailable\)/.test(line))).toBe(true)
  })
})

describe('breaking cases: the refresh', () => {
  it('a person with no subscription makes no Apple call', async () => {
    const caller = await person()
    const response = await s.call('refresh', caller.token)
    expect(await entitlementOf(response)).toMatchObject({ state: 'lapsed', entitled: false })
    expect(s.apple.calls).toEqual([])
  })

  it('asks about a row at most once in 10 minutes', async () => {
    const caller = await person()
    const id = '2000000000000601'
    storedRow({ id, userId: caller.id, checked: iso(NOW.getTime() - 10 * MINUTE + 1) })
    s.apple.addPurchase({ originalTransactionId: id, transactionId: id })
    await s.call('refresh', caller.token)
    expect(s.apple.calls).toEqual([])
    s.now = new Date(NOW.getTime() + 1)
    await s.call('refresh', caller.token)
    expect(appleCalls()).toEqual(['getAllSubscriptionStatuses'])
    s.now = new Date(NOW.getTime() + 10 * MINUTE)
    await s.call('refresh', caller.token)
    expect(appleCalls()).toEqual(['getAllSubscriptionStatuses'])
    s.now = new Date(NOW.getTime() + 10 * MINUTE + 1)
    await s.call('refresh', caller.token)
    expect(appleCalls()).toEqual(['getAllSubscriptionStatuses', 'getAllSubscriptionStatuses'])
  })

  it('asks each row in its own environment, and a Sandbox row only while the sandbox is accepted', async () => {
    const caller = await person()
    storedRow({ id: '2000000000000701', userId: caller.id, environment: 'Production', checked: iso(0) })
    storedRow({ id: '2000000000000702', userId: caller.id, environment: 'Sandbox', checked: iso(0) })
    s.apple.addPurchase({ originalTransactionId: '2000000000000701', transactionId: '2000000000000701' })
    s.apple.addPurchase({
      originalTransactionId: '2000000000000702',
      transactionId: '2000000000000702',
      environment: 'Sandbox',
    })
    await s.call('refresh', caller.token)
    expect(s.apple.calls).toEqual([
      { call: 'getAllSubscriptionStatuses', id: '2000000000000701', environment: 'Production' },
    ])
    s.env = { ...s.env, APPLE_ACCEPT_SANDBOX: '1' }
    s.now = new Date(NOW.getTime() + 11 * MINUTE)
    await s.call('refresh', caller.token)
    expect(s.apple.calls.slice(1)).toEqual([
      { call: 'getAllSubscriptionStatuses', id: '2000000000000701', environment: 'Production' },
      { call: 'getAllSubscriptionStatuses', id: '2000000000000702', environment: 'Sandbox' },
    ])
  })

  it('a try-again or a not-found from Apple leaves Apple’s answer in the row as it was, and records the ask', async () => {
    const caller = await person()
    const id = '2000000000000801'
    storedRow({ id, userId: caller.id, status: 1, expires: iso(NOW.getTime() - 2 * 60 * MINUTE), checked: iso(0) })
    s.apple.addPurchase({ originalTransactionId: id, transactionId: id })
    const before = s.rows()
    for (const [i, kind] of (['unavailable', 'timeout', 'rate_limited', 'not_found', 'rejected'] as const).entries()) {
      s.now = new Date(NOW.getTime() + i * 11 * MINUTE)
      s.apple.failNext('getAllSubscriptionStatuses', kind)
      expect((await s.call('refresh', caller.token)).status, kind).toBe(200)
      expect(s.rows(), kind).toEqual(before.map((row) => ({ ...row, checked_at: iso(s.now.getTime()) })))
    }
    expect(s.apple.calls).toHaveLength(5)
  })

  it('after Apple fails or does not know the row, the 10 minutes still hold', async () => {
    const caller = await person()
    const id = s.apple.addPurchase().transaction.transactionId
    expect((await s.claim(caller.token, id)).status).toBe(200)
    s.now = new Date(NOW.getTime() + 11 * MINUTE)
    s.apple.calls.length = 0
    for (let i = 0; i < 5; i += 1) {
      s.apple.failNext('getAllSubscriptionStatuses', i % 2 ? 'not_found' : 'unavailable')
      expect((await s.call('refresh', caller.token)).status).toBe(200)
    }
    expect(s.apple.calls).toHaveLength(1)
    // A new purchase is a claim, which no cooldown holds back.
    expect((await s.claim(caller.token, s.apple.addPurchase().transaction.transactionId)).status).toBe(200)
  })

  it('stores a renewal Apple has and Keel missed, and the clock stops', async () => {
    const caller = await person({ notEntitledSince: iso(NOW.getTime() - 2 * DAY) })
    const id = '2000000000000901'
    storedRow({ id, userId: caller.id, status: 2, expires: iso(NOW.getTime() - 2 * DAY), checked: iso(0) })
    s.apple.addPurchase({ originalTransactionId: id, transactionId: '2000000000000902' })
    expect(await entitlementOf(await s.call('refresh', caller.token))).toMatchObject({ state: 'paying' })
    expect(s.clockOf(caller.id)).toBeNull()
    expect(s.rows()[0]).toMatchObject({ checked_at: iso(NOW.getTime()), status: 1 })
  })

  it('takes an empty body or {}, and refuses anything else', async () => {
    const caller = await person()
    expect((await s.call('refresh', caller.token)).status).toBe(200)
    expect((await s.call('refresh', caller.token, { body: {} })).status).toBe(200)
    expect((await s.call('refresh', caller.token, { body: { transactionId: '1' } })).status).toBe(400)
  })
})

describe('the log', () => {
  it('holds no tag, session token or address from the claims and refreshes above', async () => {
    const caller = await person()
    const other = await person()
    const tag = await s.tagOf(caller.token)
    const otherTag = await s.tagOf(other.token)
    const a = s.apple.addPurchase({ appAccountToken: otherTag })
    const b = s.apple.addPurchase()
    s.apple.failNext('setAppAccountToken', 'rejected')
    s.apple.failNext('getAllSubscriptionStatuses', 'malformed')
    await s.claim(caller.token, a.transaction.transactionId)
    await s.claim(caller.token, b.transaction.transactionId)
    s.apple.failNext('getTransactionInfo', 'unauthorized')
    await s.claim(caller.token, b.transaction.transactionId)
    await s.call('refresh', caller.token)
    expect(logged.length).toBeGreaterThan(0)
    for (const secret of [tag, otherTag, caller.token, other.token, 'person@example.com']) {
      expect(logged.filter((line) => line.toLowerCase().includes(secret.toLowerCase()))).toEqual([])
    }
  })
})

describe('the routes the middleware serves', () => {
  it.each<StoreRoute>(['token', 'claim', 'refresh'])(
    '%s is a store route on the allowed list for a lapsed person',
    async (route) => {
      const caller = await person()
      const response = await s.call(route, caller.token, route === 'claim' ? { body: { transactionId: '1' } } : {})
      expect(response.status).not.toBe(402)
    },
  )
})
