import type {
  AppleErrorKind,
  AppleNotificationHistoryQuery,
  AppleNotificationRecord,
  AppleRenewalInfo,
  AppleSubscriptionStatus,
  AppleSubscriptionStatuses,
  AppleTransaction,
  AppleEnvironment,
} from './appleStoreApi'

/** What the fake Apple holds for one subscription. */
export interface FakePurchase {
  transaction: AppleTransaction
  status: AppleSubscriptionStatus
  renewal: AppleRenewalInfo
}

const DAY_MS = 86_400_000

/** The HTTP status Apple answers with for each kind of failure; a timeout has none. */
export const FAILURE_STATUS: Record<AppleErrorKind, number> = {
  not_found: 404,
  unauthorized: 401,
  rate_limited: 429,
  unavailable: 500,
  timeout: 0,
  rejected: 400,
  malformed: 200,
  mismatch: 200,
}

/** Every failure, a bad argument included, as a rejected promise, the way the real client's async calls fail. */
export function answer<T>(run: () => T): Promise<T> {
  try {
    return Promise.resolve(run())
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error('fake Apple failed'))
  }
}

/** An active monthly production purchase made `now`, with `fields`, `status` and `renewal` laid over it. */
export function fakePurchase(
  defaults: { originalTransactionId: string; bundleId: string; productId: string; now: number },
  fields: Partial<AppleTransaction>,
  status: AppleSubscriptionStatus,
  renewal: Partial<AppleRenewalInfo>,
): FakePurchase {
  const { now } = defaults
  const originalTransactionId = fields.originalTransactionId ?? defaults.originalTransactionId
  const transaction: AppleTransaction = {
    transactionId: originalTransactionId,
    originalTransactionId,
    bundleId: defaults.bundleId,
    productId: defaults.productId,
    purchaseDate: now,
    expiresDate: now + 30 * DAY_MS,
    environment: 'Production',
    inAppOwnershipType: 'PURCHASED',
    appAccountToken: null,
    revocationDate: null,
    isUpgraded: false,
    offerType: null,
    signedDate: now,
    ...fields,
  }
  return {
    transaction,
    status,
    renewal: {
      originalTransactionId,
      autoRenewStatus: 1,
      autoRenewProductId: transaction.productId,
      gracePeriodExpiresDate: null,
      isInBillingRetryPeriod: false,
      signedDate: now,
      ...renewal,
    },
  }
}

/** Apple's statuses answer about one purchase, signed at `signedAt` as Apple signs each answer when it is asked. */
export function fakeStatuses(
  found: FakePurchase,
  signedAt: number,
): AppleSubscriptionStatuses {
  return {
    environment: found.transaction.environment,
    bundleId: found.transaction.bundleId,
    appAppleId: null,
    groups: [
      {
        subscriptionGroupIdentifier: 'fake-group',
        lastTransactions: [
          {
            originalTransactionId: found.transaction.originalTransactionId,
            status: found.status,
            transaction: { ...found.transaction, signedDate: signedAt },
            renewal: { ...found.renewal, signedDate: signedAt },
          },
        ],
      },
    ],
  }
}

/** Whether Apple's history call with `query` in `environment` would list `n`. */
export function inHistory(
  n: AppleNotificationRecord,
  query: AppleNotificationHistoryQuery,
  environment: AppleEnvironment,
): boolean {
  return (
    n.signedDate >= query.startDate &&
    n.signedDate <= query.endDate &&
    (n.environment ?? 'Production') === environment &&
    (query.transactionId === undefined || n.originalTransactionId === query.transactionId) &&
    (query.notificationType === undefined || n.notificationType === query.notificationType)
  )
}
