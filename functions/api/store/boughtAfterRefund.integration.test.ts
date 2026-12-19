// @vitest-environment node
/**
 * Ana's subscription was refunded with most of its period left, and the same Apple account buys again. The one who paid
 * for the new purchase gets it, whoever asks first, and nobody keeps or gains a day that Apple gave the money back for.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { notificationsRoute } from '#functions/_shared/store/notifications.ts'
import { TEST_APPLE, signedLikeApple, testTransactionPayload } from '#functions/_shared/testing/appleTesting.ts'
import { invokeAsSession } from '#functions/_shared/testing/invokeAsSession.ts'
import { createStoreWorld, type StoreWorld } from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

const DAY = 86_400_000
/** The last second of a leap day. */
const NOW = Date.UTC(2028, 1, 29, 23, 59, 59)
const ID = '2000000000000001'
const NEW_PURCHASE = '2000000000000003'
const iso = (ms: number) => new Date(ms).toISOString()

interface Person {
  id: number
  token: string
}

let s: StoreWorld
let ana: Person
let ben: Person

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  s.env = { ...s.env, SIGN_IN_RATE_KEY: ['rate', 'key', 'for', 'tests'].join('-') }
  const person = async (): Promise<Person> => {
    const id = s.addUser()
    return { id, token: await s.signIn(id) }
  }
  ana = await person()
  ben = await person()
})

interface Row {
  status?: number
  product?: string
  expires?: number
  revoked?: number | null
  autoRenew?: number
  inIntroOffer?: number
  signed?: number
}

/** Ana's row as Keel holds it: a year refunded 20 days ago with 300 days left, unless the test says otherwise. */
function anasRow(row: Row = {}) {
  const revoked = row.revoked === undefined ? NOW - 20 * DAY : row.revoked
  s.sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         revoked_at, auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
       VALUES (?, ?, 'Production', ?, ?, ?, ?, ?, ?, ?, ?, '2027-01-01T00:00:00.000Z')`,
    )
    .run(
      ID,
      ana.id,
      row.product ?? 'test_yearly',
      row.status ?? 5,
      iso(row.expires ?? NOW + 300 * DAY),
      revoked === null ? null : iso(revoked),
      row.autoRenew ?? 0,
      row.inIntroOffer ?? 0,
      iso(row.signed ?? NOW - 19 * DAY),
      iso(row.signed ?? NOW - 19 * DAY),
    )
}

type Fields = NonNullable<Parameters<StoreWorld['apple']['addPurchase']>[0]>

/** The new purchase, which Apple now answers about under the same id. */
async function buys(
  who: Person,
  fields: Fields = {},
  status: 1 | 5 = 1,
) {
  return s.apple.addPurchase(
    {
      originalTransactionId: ID,
      transactionId: NEW_PURCHASE,
      appAccountToken: await s.tagOf(who.token),
      purchaseDate: NOW - 1000,
      expiresDate: NOW + 30 * DAY,
      ...fields,
    },
    status,
  )
}

const entitlementOf = (who: Person) => getEntitlement(s.env.DB, who.id, s.now)
const stateOf = async (who: Person) => (await entitlementOf(who)).state
const refresh = async (who: Person) => {
  s.now = new Date(s.now.getTime() + DAY / 24)
  expect((await s.call('refresh', who.token)).status).toBe(200)
}
const claims = async (
  who: Person,
  id = NEW_PURCHASE,
) => (await s.claim(who.token, id)).status

describe('refunded, then bought again before the old period would have ended', () => {
  it.each([
    { name: 'a year with 300 days left', row: {} },
    { name: 'a month with a day left', row: { product: 'test_monthly', expires: NOW + DAY, revoked: NOW - 2000 } },
    { name: 'the free month', row: { product: 'test_monthly', inIntroOffer: 1, expires: NOW + 9 * DAY } },
    { name: 'auto-renew still on', row: { autoRenew: 1 } },
    { name: 'an active row with a refund date', row: { status: 1, autoRenew: 1 } },
  ])('from another sign-in, $name: the claim is taken, whoever asks first', async ({ row }) => {
    for (const first of ['claim', 'refresh'] as const) {
      s.sqlite.exec('DELETE FROM apple_subscriptions; UPDATE users SET not_entitled_since = NULL')
      anasRow(row)
      await buys(ben)
      if (first === 'refresh') await refresh(ana)
      expect(await claims(ben), first).toBe(200)
      await refresh(ana)
      expect(s.rows(), first).toHaveLength(1)
      expect(s.holderOf(ID), first).toBe(ben.id)
      expect([await stateOf(ben), await stateOf(ana)], first).toEqual(['paying', 'lapsed'])
      // Ben has the period he paid for, not the one refunded, and Ana's 90 days run from her refund.
      expect((await entitlementOf(ben)).until).toBe(iso(NOW + 30 * DAY))
      expect(s.clockOf(ben.id)).toBeNull()
      expect(s.clockOf(ana.id)).toBe(iso(row.revoked ?? NOW - 20 * DAY))
    }
  })

  it('from the same sign-in: it stays there, by claim or by refresh, and no other sign-in can take it', async () => {
    for (const how of ['claim', 'refresh'] as const) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      anasRow()
      await buys(ana)
      expect(await claims(ben)).toBe(409)
      expect(await stateOf(ana)).toBe('refunded')
      if (how === 'claim') expect(await claims(ana)).toBe(200)
      else await refresh(ana)
      expect([s.holderOf(ID), await stateOf(ana), await stateOf(ben)], how).toEqual([ana.id, 'paying', 'lapsed'])
      expect(s.clockOf(ana.id)).toBeNull()
    }
  })

  it('a purchase made before the refund, or at that very moment, does not move the row', async () => {
    anasRow()
    for (const purchaseDate of [NOW - 60 * DAY, NOW - 20 * DAY - 1, NOW - 20 * DAY]) {
      await buys(ben, { purchaseDate })
      expect(await claims(ben), iso(purchaseDate)).toBe(409)
    }
    await buys(ben, { purchaseDate: NOW - 20 * DAY + 1 })
    expect(await claims(ben)).toBe(200)
  })

  it('a purchase without the caller’s tag does not move it', async () => {
    anasRow()
    await buys(ben, { appAccountToken: null })
    expect(await claims(ben)).toBe(409)
    expect(s.holderOf(ID)).toBe(ana.id)
  })

  it('a period refunded after it had already ended still ended at its expiry', async () => {
    anasRow({ expires: NOW - 10 * DAY, revoked: NOW - 2 * DAY })
    await buys(ben, { purchaseDate: NOW - 5 * DAY })
    expect(await claims(ben)).toBe(200)
    expect(await stateOf(ben)).toBe('paying')
  })

  it('a revoked row with no refund date, or one that cannot be read, waits for a date it can trust', async () => {
    anasRow({ revoked: null })
    await buys(ben)
    expect(await claims(ben)).toBe(409)
    s.sqlite.exec("UPDATE apple_subscriptions SET revoked_at = 'yesterday'")
    expect(await claims(ben)).toBe(409)
    expect(s.holderOf(ID)).toBe(ana.id)
  })

  it('a refund taken back while the claim runs: the row is live again and does not move', async () => {
    anasRow()
    await buys(ben)
    s.world.intercept((sql) => {
      if (!/SET user_id = excluded.user_id/.test(sql)) return
      s.world.intercept(() => undefined)
      s.sqlite
        .prepare('UPDATE apple_subscriptions SET status = 1, revoked_at = NULL, apple_signed_at = ?')
        .run(iso(NOW - 500))
    })
    expect(await claims(ben)).toBe(409)
    expect([s.holderOf(ID), await stateOf(ana), await stateOf(ben)]).toEqual([ana.id, 'paying', 'lapsed'])
    expect(s.clockOf(ana.id)).toBeNull()
  })

  it('Ben’s purchase is refunded too, and Ana buys a third time: each time it goes to the one who paid', async () => {
    anasRow()
    const bens = await buys(ben, { purchaseDate: NOW - 5 * DAY })
    expect(await claims(ben)).toBe(200)
    bens.transaction = { ...bens.transaction, revocationDate: NOW - DAY }
    bens.status = 5
    await refresh(ben)
    expect([await stateOf(ben), await stateOf(ana)]).toEqual(['refunded', 'lapsed'])
    await buys(ana, { transactionId: '2000000000000004' })
    await refresh(ben)
    expect(await claims(ana, '2000000000000004')).toBe(200)
    expect([s.holderOf(ID), await stateOf(ana), await stateOf(ben)]).toEqual([ana.id, 'paying', 'lapsed'])
    // Ben's refunded purchase, sent again, takes nothing back.
    expect(await claims(ben, '2000000000000004')).toBe(409)
  })

  it('a purchase already refunded when it is claimed lets nobody in', async () => {
    anasRow()
    await buys(ben, { purchaseDate: NOW - 5 * DAY, revocationDate: NOW - DAY }, 5)
    expect(await claims(ben)).toBe(200)
    expect([await stateOf(ben), await stateOf(ana)]).toEqual(['refunded', 'lapsed'])
  })
})

describe('a family share', () => {
  it.each([
    { name: 'shared', fields: {}, status: 1 as const },
    { name: 'taken back', fields: { revocationDate: NOW - 500 }, status: 5 as const },
  ])('$name: it is not a purchase, so it moves nothing and is never stored', async ({ fields, status }) => {
    anasRow()
    const before = s.rows()[0]
    await buys(ben, { inAppOwnershipType: 'FAMILY_SHARED', ...fields }, status)
    expect(await claims(ben)).toBe(422)
    await refresh(ana)
    expect(s.rows()).toEqual([{ ...before, checked_at: s.now.toISOString() }])
    expect([await stateOf(ana), await stateOf(ben)]).toEqual(['refunded', 'lapsed'])
  })
})

describe('bought again before Keel hears of the refund', () => {
  const END = NOW + 300 * DAY
  const REFUNDED = NOW - 3 * DAY
  /** Ana's row still reads as paid for: Apple's last answer is from before the refund. */
  const stillPaying = (row: Row = {}) => anasRow({ status: 1, autoRenew: 1, revoked: null, expires: END, ...row })

  /** Ana's period as Apple's history tells it whenever it is asked: refunded three days ago unless the test says otherwise. */
  function anasPeriod(fields: Fields = {}) {
    const { transaction } = s.apple.purchases.get(ID) as Awaited<ReturnType<typeof buys>>
    const period = {
      ...transaction,
      transactionId: '2000000000000002',
      productId: 'test_yearly',
      appAccountToken: null,
      purchaseDate: END - 365 * DAY,
      expiresDate: END,
      revocationDate: REFUNDED,
      ...fields,
    }
    s.apple.earlier.push(period)
    return period
  }

  /** Apple posts a notice about the subscription, signed now. */
  async function notice(type: string): Promise<number> {
    const signedPayload = await signedLikeApple({
      notificationType: type,
      notificationUUID: ['00000000', '0000', '4000', '8000', '0000000000ab'].join('-'),
      signedDate: s.now.getTime(),
      data: {
        bundleId: TEST_APPLE.bundleId,
        environment: 'Production',
        signedTransactionInfo: await signedLikeApple(testTransactionPayload({ originalTransactionId: ID })),
      },
    })
    const handler = notificationsRoute({ apple: () => Promise.resolve(s.appleFor), now: () => s.now })
    const response = await invokeAsSession(handler, s.env, {
      path: '/api/store/apple/notifications',
      method: 'POST',
      body: { signedPayload },
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    })
    s.now = new Date(s.now.getTime() + 1000)
    return response.status
  }
  const historyAsked = () => s.apple.calls.filter((c) => c.call === 'getTransactionHistory').length

  const steps = {
    claim: async () => expect(await claims(ben)).toBe(200),
    'the notice of the new purchase': async () => expect(await notice('SUBSCRIBED')).toBe(200),
    'the notice of the refund': async () => expect(await notice('REFUND')).toBe(200),
    'Ana’s refresh': () => refresh(ana),
  }
  type Step = keyof typeof steps

  it.each<{ order: Step[] }>([
    { order: ['claim', 'the notice of the new purchase', 'the notice of the refund'] },
    { order: ['claim', 'the notice of the refund', 'the notice of the refund', 'Ana’s refresh'] },
    { order: ['the notice of the new purchase', 'claim', 'the notice of the refund'] },
    {
      order: ['the notice of the new purchase', 'the notice of the new purchase', 'the notice of the refund', 'claim'],
    },
    { order: ['the notice of the refund', 'the notice of the new purchase', 'claim', 'the notice of the refund'] },
    { order: ['Ana’s refresh', 'the notice of the refund', 'claim', 'Ana’s refresh'] },
  ])('$order: Ben has what he paid for, and Ana’s access ends at her refund', async ({ order }) => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    for (const step of order) {
      await steps[step]()
      // From the first time Keel asks, Ana is out, and at no point do both have it.
      expect([await stateOf(ana), s.rows().length], step).toEqual([
        s.holderOf(ID) === ana.id ? 'refunded' : 'lapsed',
        1,
      ])
    }
    expect([s.holderOf(ID), await stateOf(ben)]).toEqual([ben.id, 'paying'])
    expect((await entitlementOf(ben)).until).toBe(iso(NOW + 30 * DAY))
    expect([s.clockOf(ben.id), s.clockOf(ana.id)]).toEqual([null, iso(REFUNDED)])
  })

  it('until Ben claims, nobody is in, and Ana’s 90 days run from the refund', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    await refresh(ana)
    expect(s.rows()[0]).toMatchObject({ user_id: ana.id, status: 5, revoked_at: iso(REFUNDED), expires_at: iso(END) })
    expect([await stateOf(ana), await stateOf(ben)]).toEqual(['refunded', 'lapsed'])
    expect((await entitlementOf(ana)).removeAfter).toBe(iso(REFUNDED + 90 * DAY))
  })

  it('a refund Keel holds already is not written again: Ana’s row waits for Ben’s claim as it was', async () => {
    anasRow()
    await buys(ben)
    anasPeriod({ revocationDate: NOW - 20 * DAY })
    const before = s.rows()
    await refresh(ana)
    expect(historyAsked()).toBe(1)
    expect(s.rows()).toEqual([{ ...before[0], checked_at: s.now.toISOString() }])
    expect(await claims(ben)).toBe(200)
  })

  it('the refund’s notice comes a minute after the purchase’s: Apple is not waited for, and it changes nothing', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    expect(await notice('SUBSCRIBED')).toBe(200)
    expect([await stateOf(ana), s.holderOf(ID)]).toEqual(['refunded', ana.id])
    s.now = new Date(NOW + 60_000)
    expect(await notice('REFUND')).toBe(200)
    expect(await claims(ben)).toBe(200)
    expect([s.holderOf(ID), await stateOf(ben), await stateOf(ana)]).toEqual([ben.id, 'paying', 'lapsed'])
  })

  it('Apple’s full answer fails after the claim: Ben still has what he bought, not the refund read just before', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    // Apple signs each answer when asked, so its history is signed after its answer about the purchase.
    const asked = vi.spyOn(s.apple, 'getTransactionHistory')
    asked.mockImplementation(() => {
      s.now = new Date(s.now.getTime() + 1000)
      return Promise.resolve(s.apple.earlier.map((t) => ({ ...t, signedDate: s.now.getTime() })))
    })
    s.apple.failNext('getAllSubscriptionStatuses', 'timeout')
    expect(await claims(ben)).toBe(200)
    expect([s.holderOf(ID), await stateOf(ben)]).toEqual([ben.id, 'paying'])
  })

  it('Ben claims at the very moment he buys: the purchase is still the newer of the two', async () => {
    stillPaying()
    await buys(ben, { purchaseDate: NOW })
    anasPeriod()
    expect(await claims(ben)).toBe(200)
    expect([s.holderOf(ID), await stateOf(ben), await stateOf(ana)]).toEqual([ben.id, 'paying', 'lapsed'])
  })

  it('Ben’s purchase renews before he or any notice of it reaches Keel: it is still his', async () => {
    for (const row of [{}, { status: 5, autoRenew: 0, revoked: REFUNDED, signed: REFUNDED + 1000 }]) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      s.apple.earlier.length = 0
      stillPaying(row)
      await buys(ben)
      anasPeriod()
      anasPeriod({
        transactionId: '2000000000000004',
        appAccountToken: await s.tagOf(ben.token),
        purchaseDate: REFUNDED + DAY,
        expiresDate: NOW - 1000,
        revocationDate: null,
      })
      await refresh(ana)
      expect([await stateOf(ana), s.holderOf(ID)]).toEqual(['refunded', ana.id])
      expect(await claims(ben)).toBe(200)
    }
  })

  it('bought in the day Keel still waits for a renewal: a refund counts, and without one it is taken for the renewal', async () => {
    for (const [revocationDate, status] of [
      [NOW - 2 * DAY, 200],
      [null, 409],
    ] as const) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      s.apple.earlier.length = 0
      stillPaying({ expires: NOW - DAY / 2 })
      expect(await stateOf(ana)).toBe('renewing')
      await buys(ben)
      anasPeriod({ expiresDate: NOW - DAY / 2, revocationDate })
      expect(await claims(ben)).toBe(status)
    }
  })

  const replaced = (fields: Fields = {}): Fields => ({ isUpgraded: true, revocationDate: NOW - 10 * DAY, ...fields })
  const NEXT = { transactionId: '2000000000000005', purchaseDate: NOW - 10 * DAY, expiresDate: NOW + 20 * DAY }
  const RENEWED = {
    transactionId: '2000000000000006',
    purchaseDate: NOW - 4 * DAY,
    expiresDate: NOW - 1000,
    revocationDate: null,
  }

  it.each<{ name: string; periods: Fields[] }>([
    { name: 'the period was not refunded', periods: [{ revocationDate: null }] },
    { name: 'Apple’s history does not hold the period', periods: [] },
    {
      name: 'only an older period was refunded',
      periods: [{ expiresDate: END - 365 * DAY }, { revocationDate: null }],
    },
    { name: 'the refund came after the purchase', periods: [{ revocationDate: NOW - 500 }] },
    { name: 'the refund came at the moment of the purchase', periods: [{ revocationDate: NOW - 1000 }] },
    { name: 'it was a family share', periods: [{ inAppOwnershipType: 'FAMILY_SHARED' }] },
    {
      name: 'another subscription of the customer’s was refunded',
      periods: [{ originalTransactionId: '2000000000000009' }],
    },
    { name: 'the purchase is Ben’s sign-in changing the plan', periods: [replaced({ revocationDate: NOW - 1001 })] },
    {
      name: 'the plan changed before, and the period that came of it was not refunded',
      periods: [replaced(), { ...NEXT, revocationDate: null }],
    },
    {
      name: 'the plan changed twice',
      periods: [replaced(), { ...NEXT, ...replaced({ revocationDate: NOW - 1001 }) }],
    },
    {
      name: 'the plan changed before, and the refund was for a period that had already renewed',
      periods: [replaced(), { ...NEXT, expiresDate: RENEWED.purchaseDate }, RENEWED],
    },
    {
      name: 'the plan changed before, and the refund came at the moment of the renewal',
      periods: [
        replaced(),
        { ...NEXT, expiresDate: RENEWED.purchaseDate, revocationDate: RENEWED.purchaseDate },
        RENEWED,
      ],
    },
  ])('$name: the row is still Ana’s, by claim and by refresh', async ({ periods }) => {
    stillPaying()
    await buys(ben)
    for (const fields of periods) anasPeriod(fields)
    const before = s.rows()
    expect(await claims(ben)).toBe(409)
    expect(s.rows()).toEqual(before)
    await refresh(ana)
    expect([s.holderOf(ID), await stateOf(ana), await stateOf(ben)]).toEqual([ana.id, 'paying', 'lapsed'])
  })

  it('the refunded period is one Keel never heard of, after a change of plan: it counts, as that period', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod({ ...NEXT, productId: 'test_monthly' })
    anasPeriod(replaced())
    await refresh(ana)
    expect(s.rows()[0]).toMatchObject({
      user_id: ana.id,
      product_id: 'test_monthly',
      expires_at: iso(NEXT.expiresDate),
      revoked_at: iso(REFUNDED),
    })
    expect(await claims(ben)).toBe(200)
    expect([s.holderOf(ID), await stateOf(ben), await stateOf(ana)]).toEqual([ben.id, 'paying', 'lapsed'])
  })

  it('Ana bought again herself without Keel hearing, then Ben’s sign-in changes the plan: it is hers until that is refunded', async () => {
    for (const revocationDate of [null, NOW - 5000]) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      s.apple.earlier.length = 0
      anasRow()
      await buys(ben)
      anasPeriod({ revocationDate: NOW - 20 * DAY })
      const again = { ...NEXT, appAccountToken: (await s.tagOf(ana.token)).toUpperCase() }
      anasPeriod({
        ...again,
        ...(revocationDate === null ? replaced({ revocationDate: NOW - 1001 }) : { revocationDate }),
      })
      expect(await claims(ben)).toBe(revocationDate === null ? 409 : 200)
      await refresh(ana)
      expect([await stateOf(ana), await stateOf(ben)]).toEqual(
        revocationDate === null ? ['paying', 'lapsed'] : ['lapsed', 'paying'],
      )
      if (revocationDate !== null) expect(s.clockOf(ana.id)).not.toBeNull()
    }
  })

  it('a refund Apple took back without Keel hearing: Ben’s change of plan leaves Ana what she pays for', async () => {
    for (const fields of [{ revocationDate: null }, replaced({ revocationDate: NOW - 1001 })]) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      s.apple.earlier.length = 0
      anasRow()
      await buys(ben)
      anasPeriod(fields)
      const before = s.rows()
      expect(await claims(ben)).toBe(409)
      expect(s.rows()).toEqual(before)
      await refresh(ana)
      expect([s.holderOf(ID), await stateOf(ana), await stateOf(ben)]).toEqual([ana.id, 'paying', 'lapsed'])
    }
  })

  it('a period that changed while Apple’s pages were read counts as it was signed last', async () => {
    stillPaying()
    await buys(ben)
    const refunded = anasPeriod()
    const stale = { ...refunded, revocationDate: null, signedDate: NOW - 2000 }
    vi.spyOn(s.apple, 'getTransactionHistory').mockResolvedValue([{ ...refunded, signedDate: NOW - 1000 }, stale])
    expect(await claims(ben)).toBe(200)
  })

  it.each(['unavailable', 'not_found', 'rejected'] as const)(
    'when Apple’s history fails (%s) nothing is decided: the claim and the notice are wanted again, then work',
    async (kind) => {
      stillPaying()
      await buys(ben)
      anasPeriod()
      const before = s.rows()
      s.apple.failNext('getTransactionHistory', kind)
      expect(await claims(ben)).toBe(503)
      s.apple.failNext('getTransactionHistory', kind)
      expect(await notice('SUBSCRIBED')).toBe(503)
      expect(s.rows()).toEqual(before)
      s.apple.failNext('getTransactionHistory', kind)
      await refresh(ana)
      expect(s.rows()).toEqual([{ ...before[0], checked_at: s.now.toISOString() }])
      expect(await claims(ben)).toBe(200)
      expect([s.holderOf(ID), await stateOf(ben), await stateOf(ana)]).toEqual([ben.id, 'paying', 'lapsed'])
    },
  )

  it('two claims at once: one purchase, one holder, and both are told it is Ben’s', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    expect(await Promise.all([claims(ben), claims(ben), claims(ana)])).toEqual([200, 200, 409])
    expect([s.rows().length, s.holderOf(ID), await stateOf(ana)]).toEqual([1, ben.id, 'lapsed'])
  })

  it('the row leaves Ana while Apple is asked: the claim goes by whose it is then', async () => {
    stillPaying()
    await buys(ben)
    anasPeriod()
    const real = s.apple
    const history = real.getTransactionHistory.bind(real)
    vi.spyOn(real, 'getTransactionHistory').mockImplementation((...call) => {
      s.sqlite.prepare('UPDATE apple_subscriptions SET user_id = ?').run(ben.id)
      return history(...call)
    })
    expect(await claims(ben)).toBe(200)
    expect([s.holderOf(ID), await stateOf(ben)]).toEqual([ben.id, 'paying'])
  })

  it('asks only for its own buyer, about a purchase newer than the row, unless the row had ended by itself', async () => {
    const carl = { id: s.addUser(), token: '' }
    carl.token = await s.signIn(carl.id)
    stillPaying()
    await buys(ben)
    expect(await claims(carl)).toBe(409)
    expect(await claims(ana)).toBe(409)
    await buys(ana)
    expect(await claims(ana)).toBe(200)
    for (const [row, status] of [
      [{ signed: NOW - 1000 }, 409],
      [{ status: 2, autoRenew: 0, expires: NOW - 2000 }, 200],
    ] as const) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      stillPaying(row)
      await buys(ben)
      expect(await claims(ben)).toBe(status)
    }
    expect(historyAsked()).toBe(0)
  })

  it('asks in the purchase’s own environment, for what was bought before it', async () => {
    s.env = { ...s.env, APPLE_ACCEPT_SANDBOX: '1' }
    const asked = vi.spyOn(s.apple, 'getTransactionHistory')
    for (const environment of ['Production', 'Sandbox'] as const) {
      s.sqlite.exec('DELETE FROM apple_subscriptions')
      stillPaying()
      s.sqlite.prepare('UPDATE apple_subscriptions SET environment = ?').run(environment)
      await buys(ben, { environment })
      await claims(ben)
      expect(asked).toHaveBeenLastCalledWith({ transactionId: ID, purchasedBefore: NOW - 1000 }, { environment })
    }
  })
})
