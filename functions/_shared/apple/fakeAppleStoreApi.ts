import { isLocalDevelopmentHost } from '../access/accessIdentity'
import type { AppleCallName } from './appleTransport'
import { AppleApiError, isAppleTransactionId, isUuid } from './appleStoreApi'
import { FAILURE_STATUS, answer, fakePurchase, fakeStatuses, inHistory } from './fakeApplePurchases'
import type { FakePurchase } from './fakeApplePurchases'
import type {
  AppleCallOptions,
  AppleEnvironment,
  AppleErrorKind,
  AppleNotificationHistory,
  AppleNotificationHistoryQuery,
  AppleNotificationRecord,
  AppleRenewalInfo,
  AppleStoreApi,
  AppleSubscriptionStatus,
  AppleSubscriptionStatuses,
  AppleTransaction,
  AppleTransactionHistoryQuery,
} from './appleStoreApi'

export interface FakeAppleOptions {
  bundleId: string
  productIds: readonly string[]
  now: () => number
  /**
   * Answer any unknown digit-string id as a new active production purchase of the first product, as local development
   * needs: the simulator's StoreKit signs its transactions on the Mac and Apple never hears of them. Tests leave it off
   * and add the purchases they mean.
   */
  inventPurchases?: boolean
}

/**
 * Apple, in memory, for tests and for `dev:local`. It can be built only for a request to a local development host,
 * whatever the settings say, so no deployment can be made to believe purchases nobody paid for.
 */
export class FakeAppleStoreApi implements AppleStoreApi {
  readonly purchases = new Map<string, FakePurchase>()
  /** What the customer bought before the purchases above, as Apple's history tells it now. */
  readonly earlier: AppleTransaction[] = []
  readonly notifications: AppleNotificationRecord[] = []
  readonly calls: { call: AppleCallName; id: string | null; environment: AppleEnvironment | null }[] = []
  /** The tag an invented purchase carries; a store route sets it to the caller's newest. */
  inventedPurchaseTag: string | null = null
  private readonly failures: { call: AppleCallName; kind: AppleErrorKind }[] = []
  private serial = 0
  private readonly options: FakeAppleOptions

  constructor(
    request: Request,
    options: FakeAppleOptions,
  ) {
    if (!isLocalDevelopmentHost(request)) throw new Error('The fake App Store builds only on a local development host')
    this.options = options
  }

  /** Makes the next `call` fail as Apple or the network would, once. */
  failNext(
    call: AppleCallName,
    kind: AppleErrorKind,
  ): void {
    this.failures.push({ call, kind })
  }

  /** Adds a purchase as Apple would know it; fields left out are those of an active monthly production one. */
  addPurchase(
    fields: Partial<AppleTransaction> = {},
    status: AppleSubscriptionStatus = 1,
    renewal: Partial<AppleRenewalInfo> = {},
  ): FakePurchase {
    this.serial += 1
    const purchase = fakePurchase(
      {
        originalTransactionId: String(1_000_000_000_000_000 + this.serial),
        bundleId: this.options.bundleId,
        productId: this.options.productIds[0] ?? 'fake_product',
        now: this.options.now(),
      },
      fields,
      status,
      renewal,
    )
    this.purchases.set(purchase.transaction.originalTransactionId, purchase)
    return purchase
  }

  private enter(
    call: AppleCallName,
    id: string | null,
    environment: AppleEnvironment | null,
  ): void {
    this.calls.push({ call, id, environment })
    const at = this.failures.findIndex((f) => f.call === call)
    if (at < 0) return
    const { kind } = this.failures.splice(at, 1)[0] as { kind: AppleErrorKind }
    throw new AppleApiError(kind, FAILURE_STATUS[kind], kind === 'not_found' ? 4040010 : null)
  }

  private find(
    id: string,
    options: AppleCallOptions | undefined,
  ): FakePurchase {
    if (!isAppleTransactionId(id)) throw new TypeError('Not an Apple transaction id')
    let found = [...this.purchases.values()].find(
      (p) => p.transaction.transactionId === id || p.transaction.originalTransactionId === id,
    )
    if (!found && this.options.inventPurchases) {
      found = this.addPurchase({
        transactionId: id,
        originalTransactionId: id,
        ...(this.inventedPurchaseTag === null ? {} : { appAccountToken: this.inventedPurchaseTag }),
      })
    }
    if (!found || (options?.environment && options.environment !== found.transaction.environment)) {
      throw new AppleApiError('not_found', 404, 4040010)
    }
    return found
  }

  getTransactionInfo(
    transactionId: string,
    options?: AppleCallOptions,
  ): Promise<AppleTransaction> {
    return answer(() => {
      this.enter('getTransactionInfo', transactionId, options?.environment ?? null)
      return { ...this.find(transactionId, options).transaction, signedDate: this.options.now() }
    })
  }

  getAllSubscriptionStatuses(
    transactionId: string,
    options?: AppleCallOptions,
  ): Promise<AppleSubscriptionStatuses> {
    return answer(() => {
      this.enter('getAllSubscriptionStatuses', transactionId, options?.environment ?? null)
      return fakeStatuses(this.find(transactionId, options), this.options.now())
    })
  }

  /** One customer bought everything in `earlier`, as Apple answers by customer and not by subscription. */
  getTransactionHistory(
    { transactionId, purchasedBefore }: AppleTransactionHistoryQuery,
    options?: AppleCallOptions,
  ): Promise<AppleTransaction[]> {
    return answer(() => {
      this.enter('getTransactionHistory', transactionId, options?.environment ?? null)
      const { transaction } = this.find(transactionId, options)
      return [...this.earlier, transaction]
        .filter((t) => t.environment === transaction.environment && t.purchaseDate < purchasedBefore)
        .map((t) => ({ ...t, signedDate: this.options.now() }))
    })
  }

  getNotificationHistory(
    query: AppleNotificationHistoryQuery,
    options?: AppleCallOptions,
  ): Promise<AppleNotificationHistory> {
    return answer(() => {
      this.enter('getNotificationHistory', query.transactionId ?? null, options?.environment ?? null)
      const environment = options?.environment ?? 'Production'
      return { notifications: this.notifications.filter((n) => inHistory(n, query, environment)), truncated: false }
    })
  }

  requestTestNotification(options?: AppleCallOptions): Promise<string> {
    return answer(() => {
      this.enter('requestTestNotification', null, options?.environment ?? null)
      this.serial += 1
      return `fake-test-notification-${this.serial}`
    })
  }

  setAppAccountToken(
    originalTransactionId: string,
    appAccountToken: string,
    environment: AppleEnvironment,
  ): Promise<void> {
    return answer(() => {
      this.enter('setAppAccountToken', originalTransactionId, environment)
      if (!isUuid(appAccountToken)) throw new TypeError('An app account token is a UUID')
      const found = this.purchases.get(originalTransactionId)
      if (!found || found.transaction.environment !== environment) throw new AppleApiError('rejected', 404)
      found.transaction = { ...found.transaction, appAccountToken }
    })
  }
}
