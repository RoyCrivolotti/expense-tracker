// @vitest-environment node
/**
 * Ana's subscription was refunded with most of its period left, and the same Apple account buys again. The one who paid
 * for the new purchase gets it, whoever asks first, and nobody keeps or gains a day that Apple gave the money back for.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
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
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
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
      iso(NOW - 19 * DAY),
      iso(NOW - 19 * DAY),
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
