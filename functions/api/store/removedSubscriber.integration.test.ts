// @vitest-environment node
/**
 * A subscription whose person was removed. Keel keeps nothing of it, not even its number, while at Apple it goes on:
 * Apple still charges, still sends notices, and still holds the tag the purchase was made with. Ana bought and is
 * removed. Her purchase must still open a new account, must open nobody else's by itself, and Apple's notices about it
 * must find nothing to change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakePurchase } from '#functions/_shared/apple/fakeApplePurchases.ts'
import { removeUser } from '#functions/_shared/auth/removeUser.ts'
import { notificationsRoute } from '#functions/_shared/store/notifications.ts'
import { TEST_APPLE, signedLikeApple, testTransactionPayload } from '#functions/_shared/testing/appleTesting.ts'
import { invokeAsSession } from '#functions/_shared/testing/invokeAsSession.ts'
import { createStoreWorld, type StoreWorld } from '#functions/_shared/testing/storeWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

const DAY = 86_400_000
const NOW = Date.UTC(2027, 2, 31, 23, 59, 59)

let s: StoreWorld

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  s = createStoreWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, new Date(NOW))
  s.env = { ...s.env, SIGN_IN_RATE_KEY: ['rate', 'key', 'for', 'tests'].join('-') }
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function person() {
  const id = s.addUser({ notEntitledSince: '2027-01-01T00:00:00.000Z' })
  return { id, token: await s.signIn(id) }
}

const remove = (id: number) => removeUser(s.env, id, { way: 'asked' }, (statements) => s.env.DB.batch(statements))

/** Ana bought with her own tag, claimed it, and was removed. At Apple everything is as she left it. */
async function removedSubscriber(): Promise<{ purchase: FakePurchase; tag: string }> {
  const ana = await person()
  const tag = await s.tagOf(ana.token)
  const purchase = s.apple.addPurchase({ appAccountToken: tag, expiresDate: NOW + 20 * DAY })
  expect((await s.claim(ana.token, purchase.transaction.transactionId)).status).toBe(200)
  await remove(ana.id)
  return { purchase, tag }
}

const tagAtApple = (purchase: FakePurchase) =>
  s.apple.purchases.get(purchase.transaction.originalTransactionId)?.transaction.appAccountToken

const stateAfter = async (response: Response) =>
  (await response.json<{ entitlement: { state: string } }>()).entitlement.state

const notice = async (purchase: FakePurchase): Promise<Response> => {
  const signedTransactionInfo = await signedLikeApple({
    ...testTransactionPayload(),
    originalTransactionId: purchase.transaction.originalTransactionId,
  })
  const signedPayload = await signedLikeApple({
    notificationType: 'DID_RENEW',
    notificationUUID: crypto.randomUUID(),
    version: '2.0',
    signedDate: s.now.getTime(),
    data: { bundleId: TEST_APPLE.bundleId, environment: 'Production', signedTransactionInfo },
  })
  const handler = notificationsRoute({ apple: () => Promise.resolve(s.appleFor), now: () => s.now })
  const headers = { 'cf-connecting-ip': '203.0.113.7' }
  return invokeAsSession(handler, s.env, {
    path: '/api/store/apple/notifications',
    method: 'POST',
    body: { signedPayload },
    headers,
  })
}

describe('a removed person’s subscription', () => {
  it('leaves no number, no tag and no row behind', async () => {
    const { purchase, tag } = await removedSubscriber()
    expect(s.rows()).toEqual([])
    expect(s.sqlite.prepare('SELECT * FROM store_tokens').all()).toEqual([])
    expect(tagAtApple(purchase)).toBe(tag)
  })

  it('opens a new account by Restore: Apple is asked again, and the purchase then carries the new tag', async () => {
    const { purchase, tag } = await removedSubscriber()
    const back = await person()
    const restored = await s.claim(back.token, purchase.transaction.transactionId)
    expect(restored.status).toBe(200)
    expect(await stateAfter(restored)).toBe('paying')
    expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(back.id)
    expect(s.clockOf(back.id)).toBeNull()
    expect(tagAtApple(purchase)).toBe(await s.tagOf(back.token))
    expect(tagAtApple(purchase)).not.toBe(tag)
  })

  it('opens a new account after it was bought again, and after a refund and a new purchase', async () => {
    const { purchase, tag } = await removedSubscriber()
    const { originalTransactionId } = purchase.transaction
    for (const [transactionId, days] of [
      ['2000000000000901', 40],
      ['2000000000000902', 80],
    ] as const) {
      s.now = new Date(NOW + days * DAY)
      s.apple.addPurchase({
        originalTransactionId,
        transactionId,
        appAccountToken: tag,
        purchaseDate: s.now.getTime() - 1000,
        expiresDate: s.now.getTime() + 30 * DAY,
      })
      const back = await person()
      expect(await stateAfter(await s.claim(back.token, transactionId))).toBe('paying')
      expect(s.holderOf(originalTransactionId)).toBe(back.id)
      await remove(back.id)
    }
  })

  it('the old tag hands the purchase to nobody: once claimed again it is refused to everybody else', async () => {
    const { purchase } = await removedSubscriber()
    // The new claim's stamp never reached Apple, so the purchase still carries the removed person's tag.
    s.apple.failNext('setAppAccountToken', 'unavailable')
    const back = await person()
    expect((await s.claim(back.token, purchase.transaction.transactionId)).status).toBe(200)
    const other = await person()
    expect((await s.claim(other.token, purchase.transaction.transactionId)).status).toBe(409)
    expect(s.holderOf(purchase.transaction.originalTransactionId)).toBe(back.id)
    s.now = new Date(NOW + DAY)
    expect(await stateAfter(await s.call('refresh', back.token))).toBe('paying')
  })

  it('a notice from Apple about it is heard, asks nothing and writes nothing', async () => {
    const { purchase } = await removedSubscriber()
    const asked = s.apple.calls.length
    const users = s.sqlite.prepare('SELECT * FROM users').all()
    expect((await notice(purchase)).status).toBe(200)
    expect(s.rows()).toEqual([])
    expect(s.sqlite.prepare('SELECT * FROM users').all()).toEqual(users)
    expect(s.apple.calls).toHaveLength(asked)
  })
})

describe('an answer from Apple that was on its way when the person was removed', () => {
  /** Ana, whose removal lands just before the statement that stores Apple's answer. */
  async function removedWhileAsking(): Promise<{
    ana: { id: number; token: string }
    purchase: FakePurchase
    answerAtOnce: () => void
  }> {
    const ana = await person()
    const purchase = s.apple.addPurchase()
    expect((await s.claim(ana.token, purchase.transaction.transactionId)).status).toBe(200)
    s.now = new Date(NOW + DAY)
    const statuses = s.apple.getAllSubscriptionStatuses.bind(s.apple)
    const asking = vi.spyOn(s.apple, 'getAllSubscriptionStatuses').mockImplementation(async (...asked) => {
      const answer = await statuses(...asked)
      const db = s.env.DB
      const batch = db.batch.bind(db)
      db.batch = async <T>(statements: D1PreparedStatement[]) => {
        db.batch = batch
        await remove(ana.id)
        return batch<T>(statements)
      }
      return answer
    })
    return { ana, purchase, answerAtOnce: () => asking.mockRestore() }
  }

  it('a notice does not bring the subscription back, and the one Apple sends again is heard', async () => {
    const { purchase, answerAtOnce } = await removedWhileAsking()
    expect((await notice(purchase)).status).toBe(503)
    expect(s.sqlite.prepare('SELECT * FROM users WHERE legacy_owner IS NULL').all()).toEqual([])
    expect(s.rows()).toEqual([])
    answerAtOnce()
    expect((await notice(purchase)).status).toBe(200)
  })

  it('nor does the person’s own refresh', async () => {
    const { ana } = await removedWhileAsking()
    await s.call('refresh', ana.token)
    expect(s.sqlite.prepare('SELECT * FROM users WHERE legacy_owner IS NULL').all()).toEqual([])
    expect(s.rows()).toEqual([])
  })
})
