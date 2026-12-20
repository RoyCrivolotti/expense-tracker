// @vitest-environment node
/**
 * One Apple account, two Keel sign-ins. Ana's subscription ended, and the same Apple account subscribes again from
 * Ben's sign-in, so Apple's answer about Ana's row is now about Ben's purchase. Whoever asks first and however late Ben
 * claims, Ben's payment must be Ben's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { createStoreWorld, type StoreWorld } from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

const DAY = 86_400_000
const NOW = Date.UTC(2027, 2, 31, 23, 59, 59)
const ID = '2000000000000001'
const OLD_PURCHASE = '2000000000000002'
const NEW_PURCHASE = '2000000000000003'
/** When Ana's subscription ended. */
const ENDED = NOW - 9 * DAY
const iso = (ms: number) => new Date(ms).toISOString()

let s: StoreWorld
let ana: { id: number; token: string }
let ben: { id: number; token: string }

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  const person = async (notEntitledSince: string) => {
    const id = s.addUser({ notEntitledSince })
    return { id, token: await s.signIn(id) }
  }
  ana = await person(iso(ENDED))
  ben = await person(iso(NOW - 40 * DAY))
})

/** Ana's row, as Keel holds it. */
function anasRow(fields: { status?: number; expires?: number; autoRenew?: number; holder?: number | null } = {}) {
  s.sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
       VALUES (?, ?, 'Production', 'test_monthly', ?, ?, ?, 0, ?, ?, '2027-01-01T00:00:00.000Z')`,
    )
    .run(
      ID,
      fields.holder === undefined ? ana.id : fields.holder,
      fields.status ?? 2,
      iso(fields.expires ?? ENDED),
      fields.autoRenew ?? 0,
      iso(ENDED),
      iso(ENDED),
    )
}

const buy = (
  appAccountToken: string | null,
  purchaseDate = NOW - 1000,
) =>
  s.apple.addPurchase({
    originalTransactionId: ID,
    transactionId: NEW_PURCHASE,
    appAccountToken,
    purchaseDate,
    expiresDate: NOW + 30 * DAY,
  })

const stateOf = async (who: { id: number }) => (await getEntitlement(s.env.DB, who.id, s.now)).state
const refresh = async (who: { token: string }) => {
  const response = await s.call('refresh', who.token)
  expect(response.status).toBe(200)
  return (await response.json<{ entitlement: { state: string } }>()).entitlement.state
}
const expectBensAlone = async () => {
  expect(s.holderOf(ID)).toBe(ben.id)
  expect([await stateOf(ben), await stateOf(ana)]).toEqual(['paying', 'lapsed'])
  expect([s.clockOf(ben.id), s.clockOf(ana.id)]).toEqual([null, iso(ENDED)])
}

describe('a purchase another sign-in has yet to claim', () => {
  it('Ana refreshes first: she stays as she was, and Ben’s claim is taken', async () => {
    anasRow()
    buy(await s.tagOf(ben.token))
    const before = s.rows()[0]
    expect(await refresh(ana)).toBe('lapsed')
    expect(s.rows()).toEqual([{ ...before, checked_at: iso(NOW) }])
    expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
    await expectBensAlone()
  })

  it('Ben claims first, and Ana’s refresh after it changes nothing', async () => {
    anasRow()
    buy(await s.tagOf(ben.token))
    expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
    expect(await refresh(ana)).toBe('lapsed')
    await expectBensAlone()
  })

  it.each([1, 10, 29])('Ben claims %i days late, and Ana has refreshed every day until then', async (days) => {
    anasRow()
    buy(await s.tagOf(ben.token))
    for (let day = 0; day <= days; day += 1) {
      s.now = new Date(NOW + day * DAY)
      expect(await refresh(ana)).toBe('lapsed')
    }
    expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
    await expectBensAlone()
  })

  it('Ana’s phone sends her old purchase again: it does not take Ben’s either', async () => {
    anasRow()
    buy(await s.tagOf(ben.token))
    const real = s.apple
    const old = { ...buyerOf(ENDED), transactionId: OLD_PURCHASE }
    s.appleFor = {
      ...callsOf(real),
      getTransactionInfo: (
        id,
        options,
      ) => (id === OLD_PURCHASE ? Promise.resolve(old) : real.getTransactionInfo(id, options)),
    }
    const response = await s.claim(ana.token, OLD_PURCHASE)
    expect(response.status).toBe(200)
    expect((await response.json<{ entitlement: { state: string } }>()).entitlement.state).toBe('lapsed')
    expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
    await expectBensAlone()
  })

  it('an old untagged purchase that binds a row nobody holds does not put its claimer’s tag on Ben’s', async () => {
    anasRow({ holder: null })
    const tag = await s.tagOf(ben.token)
    const bought = buy(tag)
    const real = s.apple
    const old = { ...buyerOf(ENDED), transactionId: OLD_PURCHASE }
    s.appleFor = {
      ...callsOf(real),
      getTransactionInfo: (
        id,
        options,
      ) => (id === OLD_PURCHASE ? Promise.resolve(old) : real.getTransactionInfo(id, options)),
    }
    expect((await s.claim(ana.token, OLD_PURCHASE)).status).toBe(200)
    expect(bought.transaction.appAccountToken).toBe(tag)
    s.now = new Date(NOW + 1000)
    expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
    await expectBensAlone()
  })

  it.each(['timeout', 'not_found', 'rejected'] as const)(
    'nor when Apple’s full answer cannot be had (%s), so whose the latest purchase is was never asked',
    async (kind) => {
      anasRow({ holder: null })
      const tag = await s.tagOf(ben.token)
      const bought = buy(tag)
      const real = s.apple
      const old = { ...buyerOf(ENDED), transactionId: OLD_PURCHASE }
      s.appleFor = {
        ...callsOf(real),
        getTransactionInfo: (
          id,
          options,
        ) => (id === OLD_PURCHASE ? Promise.resolve(old) : real.getTransactionInfo(id, options)),
      }
      real.failNext('getAllSubscriptionStatuses', kind)
      expect((await s.claim(ana.token, OLD_PURCHASE)).status).toBe(200)
      expect(bought.transaction.appAccountToken).toBe(tag)
      s.now = new Date(NOW + 1000)
      expect((await s.claim(ben.token, NEW_PURCHASE)).status).toBe(200)
      await expectBensAlone()
    },
  )

  it('Ben never claims: neither is let in, and Ana’s 90 days run on from her own end', async () => {
    anasRow()
    buy(await s.tagOf(ben.token))
    s.now = new Date(NOW + 29 * DAY)
    expect(await refresh(ana)).toBe('lapsed')
    expect([await stateOf(ben), s.holderOf(ID)]).toEqual(['lapsed', ana.id])
    expect((await getEntitlement(s.env.DB, ana.id, s.now)).removeAfter).toBe(iso(ENDED + 90 * DAY))
  })
})

describe('a purchase that is the holder’s to have', () => {
  it('Ben’s account is gone: the purchase is nobody else’s, and Ana’s refresh takes it', async () => {
    anasRow()
    buy(await s.tagOf(ben.token))
    for (const sql of ['DELETE FROM sessions WHERE user_id = ?', 'DELETE FROM users WHERE id = ?']) {
      s.sqlite.prepare(sql).run(ben.id)
    }
    expect(await refresh(ana)).toBe('paying')
    expect(s.clockOf(ana.id)).toBeNull()
  })

  it('the tag is nobody’s, or there is none, or it is Ana’s own', async () => {
    const nobodys = ['00000000', '0000', '4000', '8000', '00000000000f'].join('-')
    anasRow()
    const bought = buy(nobodys)
    for (const tag of [nobodys, null, await s.tagOf(ana.token)]) {
      bought.transaction = { ...bought.transaction, appAccountToken: tag }
      s.sqlite
        .prepare('UPDATE apple_subscriptions SET status = 2, expires_at = ?, apple_signed_at = ?')
        .run(iso(ENDED), iso(ENDED))
      s.now = new Date(s.now.getTime() + DAY)
      expect(await refresh(ana), String(tag)).toBe('paying')
    }
  })

  it('Ana’s row is still active and Ben changed its plan: it stays Ana’s and keeps being updated', async () => {
    anasRow({ status: 1, autoRenew: 1, expires: NOW + 5 * DAY })
    const bought = buy(await s.tagOf(ben.token))
    expect(await refresh(ana)).toBe('paying')
    expect(s.rows()[0]).toMatchObject({ user_id: ana.id, expires_at: iso(NOW + 30 * DAY) })
    // Its renewal, bought the moment the period ended and heard of an hour later.
    s.now = new Date(NOW + 30 * DAY + DAY / 24)
    const renewed = { purchaseDate: NOW + 30 * DAY, expiresDate: NOW + 60 * DAY }
    bought.transaction = { ...bought.transaction, ...renewed }
    expect(await refresh(ana)).toBe('paying')
    // And one heard of days late: still no later purchase than the end it follows.
    s.now = new Date(NOW + 63 * DAY)
    bought.transaction = { ...bought.transaction, purchaseDate: NOW + 60 * DAY, expiresDate: NOW + 90 * DAY }
    expect(await refresh(ana)).toBe('paying')
    // Its end is hers too.
    s.now = new Date(NOW + 64 * DAY)
    bought.transaction = { ...bought.transaction, revocationDate: NOW + 63 * DAY }
    bought.status = 5
    expect(await refresh(ana)).toBe('refunded')
    expect(s.holderOf(ID)).toBe(ana.id)
  })
})

/** The purchase Ana made, which ended at `expiresDate`: untagged, and no longer Apple's latest. */
function buyerOf(expiresDate: number) {
  const { transaction } = s.apple.purchases.get(ID) as { transaction: ReturnType<typeof buy>['transaction'] }
  return { ...transaction, appAccountToken: null, purchaseDate: expiresDate - 30 * DAY, expiresDate, signedDate: NOW }
}

/** The in-memory Apple's calls as plain functions, so a test can replace one. */
function callsOf(real: StoreWorld['apple']): NonNullable<StoreWorld['appleFor']> {
  return {
    getTransactionInfo: (...call) => real.getTransactionInfo(...call),
    getAllSubscriptionStatuses: (...call) => real.getAllSubscriptionStatuses(...call),
    getTransactionHistory: (...call) => real.getTransactionHistory(...call),
    getNotificationHistory: (...call) => real.getNotificationHistory(...call),
    requestTestNotification: (...call) => real.requestTestNotification(...call),
    setAppAccountToken: (...call) => real.setAppAccountToken(...call),
  }
}
