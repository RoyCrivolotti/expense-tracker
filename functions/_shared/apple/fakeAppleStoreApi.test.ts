import { describe, expect, it } from 'vitest'
import { TEST_APPLE, TEST_NOW } from '#functions/_shared/testing/appleTesting.ts'
import { AppleApiError } from './appleStoreApi'
import { FakeAppleStoreApi } from './fakeAppleStoreApi'

const fake = () =>
  new FakeAppleStoreApi(new Request('http://localhost/'), {
    bundleId: TEST_APPLE.bundleId,
    productIds: TEST_APPLE.productIds,
    now: () => TEST_NOW,
  })

describe('FakeAppleStoreApi', () => {
  it('signs each answer when it is asked, as Apple does, so a later answer is a newer one', async () => {
    let now = TEST_NOW
    const api = new FakeAppleStoreApi(new Request('http://localhost/'), {
      bundleId: TEST_APPLE.bundleId,
      productIds: TEST_APPLE.productIds,
      now: () => now,
    })
    const id = api.addPurchase().transaction.originalTransactionId
    now += 60_000
    expect((await api.getTransactionInfo(id)).signedDate).toBe(now)
    const last = (await api.getAllSubscriptionStatuses(id)).groups[0]?.lastTransactions[0]
    expect([last?.transaction.signedDate, last?.renewal.signedDate]).toEqual([now, now])
    expect(last?.transaction.purchaseDate).toBe(TEST_NOW)
  })

  it('knows only the purchases a test adds, by either id, in their own environment', async () => {
    const api = fake()
    const added = api.addPurchase({ transactionId: '2000000000000002', environment: 'Sandbox' }, 4, {
      autoRenewStatus: 0,
    })
    const id = added.transaction.originalTransactionId
    expect((await api.getTransactionInfo('2000000000000002')).originalTransactionId).toBe(id)
    expect((await api.getTransactionInfo(id, { environment: 'Sandbox' })).environment).toBe('Sandbox')
    await expect(api.getTransactionInfo(id, { environment: 'Production' })).rejects.toMatchObject({
      kind: 'not_found',
      errorCode: 4040010,
    })
    await expect(api.getTransactionInfo('2000000000000099')).rejects.toMatchObject({ kind: 'not_found' })
    await expect(api.getTransactionInfo('../1')).rejects.toThrow(TypeError)
    const statuses = await api.getAllSubscriptionStatuses(id)
    expect(statuses.environment).toBe('Sandbox')
    expect(statuses.groups[0]?.lastTransactions[0]).toMatchObject({ status: 4, renewal: { autoRenewStatus: 0 } })
    expect(api.calls.map((c) => c.call)).toEqual([
      'getTransactionInfo',
      'getTransactionInfo',
      'getTransactionInfo',
      'getTransactionInfo',
      'getTransactionInfo',
      'getAllSubscriptionStatuses',
    ])
  })

  it('fails the next call of the kind asked for, once, as Apple would', async () => {
    const api = fake()
    const { transaction } = api.addPurchase()
    for (const [kind, status] of [
      ['unavailable', 500],
      ['timeout', 0],
      ['rate_limited', 429],
      ['unauthorized', 401],
      ['rejected', 400],
      ['malformed', 200],
      ['not_found', 404],
    ] as const) {
      api.failNext('getAllSubscriptionStatuses', kind)
      const error = await api.getAllSubscriptionStatuses(transaction.originalTransactionId).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AppleApiError)
      expect([(error as AppleApiError).kind, (error as AppleApiError).status]).toEqual([kind, status])
      await expect(api.getAllSubscriptionStatuses(transaction.originalTransactionId)).resolves.toBeDefined()
    }
    api.failNext('setAppAccountToken', 'unavailable')
    await expect(api.getTransactionInfo(transaction.transactionId)).resolves.toBeDefined()
  })

  it('stamps a tag only on a purchase it knows in that environment', async () => {
    const api = fake()
    const { transaction } = api.addPurchase()
    const tag = '00000000-0000-4000-8000-000000000003'
    await api.setAppAccountToken(transaction.originalTransactionId, tag, 'Production')
    expect((await api.getTransactionInfo(transaction.transactionId)).appAccountToken).toBe(tag)
    await expect(api.setAppAccountToken(transaction.originalTransactionId, tag, 'Sandbox')).rejects.toMatchObject({
      kind: 'rejected',
    })
    await expect(api.setAppAccountToken('2000000000000099', tag, 'Production')).rejects.toMatchObject({
      kind: 'rejected',
    })
    await expect(api.setAppAccountToken(transaction.originalTransactionId, 'x', 'Production')).rejects.toThrow(
      TypeError,
    )
  })

  it('answers all the customer bought before a date, as it stands when asked', async () => {
    let now = TEST_NOW
    const api = new FakeAppleStoreApi(new Request('http://localhost/'), {
      bundleId: TEST_APPLE.bundleId,
      productIds: TEST_APPLE.productIds,
      now: () => now,
    })
    const { transaction } = api.addPurchase()
    const id = transaction.originalTransactionId
    api.earlier.push(
      { ...transaction, transactionId: '1', purchaseDate: 10, revocationDate: 20 },
      { ...transaction, transactionId: '2', originalTransactionId: '2000000000000009', purchaseDate: 30 },
      { ...transaction, transactionId: '3', environment: 'Sandbox', purchaseDate: 30 },
    )
    now += 1000
    const ids = async (purchasedBefore: number) =>
      (await api.getTransactionHistory({ transactionId: id, purchasedBefore })).map((t) => [
        t.transactionId,
        t.signedDate,
      ])
    expect(await ids(TEST_NOW + 1)).toEqual([
      ['1', now],
      ['2', now],
      [id, now],
    ])
    expect(await ids(30)).toEqual([['1', now]])
    await expect(
      api.getTransactionHistory({ transactionId: '2000000000000099', purchasedBefore: now }),
    ).rejects.toMatchObject({ kind: 'not_found' })
  })

  it('answers its notification history by date, environment, transaction and type', async () => {
    const api = fake()
    const base = {
      subtype: null,
      bundleId: TEST_APPLE.bundleId,
      originalTransactionId: '2000000000000001',
    }
    api.notifications.push(
      { ...base, notificationUUID: 'a', notificationType: 'DID_RENEW', signedDate: 10, environment: 'Production' },
      { ...base, notificationUUID: 'b', notificationType: 'REFUND', signedDate: 20, environment: 'Production' },
      { ...base, notificationUUID: 'c', notificationType: 'DID_RENEW', signedDate: 20, environment: 'Sandbox' },
      { ...base, notificationUUID: 'd', notificationType: 'TEST', signedDate: 30, environment: null },
      { ...base, notificationUUID: 'e', notificationType: 'DID_RENEW', signedDate: 99, environment: 'Production' },
    )
    const ids = async (...args: Parameters<FakeAppleStoreApi['getNotificationHistory']>) =>
      (await api.getNotificationHistory(...args)).notifications.map((n) => n.notificationUUID)
    expect(await ids({ startDate: 0, endDate: 50 })).toEqual(['a', 'b', 'd'])
    expect(await ids({ startDate: 0, endDate: 50 }, { environment: 'Sandbox' })).toEqual(['c'])
    expect(await ids({ startDate: 15, endDate: 50, notificationType: 'REFUND' })).toEqual(['b'])
    expect(await ids({ startDate: 0, endDate: 50, transactionId: '2000000000000002' })).toEqual([])
    expect(await api.requestTestNotification()).toMatch(/^fake-test-notification-/)
  })
})
