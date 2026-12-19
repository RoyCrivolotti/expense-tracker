/**
 * The calls Keel makes to Apple's App Store Server API, as one interface with two implementations: the real client
 * (`appleClient.ts`) and the stand-in for tests and local development (`fakeAppleStoreApi.ts`). Every answer is
 * Apple's own, read from a call this server made; the shapes below hold only the fields the server uses.
 */

export type AppleEnvironment = 'Production' | 'Sandbox'

/** A transaction as Apple's own answer describes it. Dates are UNIX milliseconds. */
export interface AppleTransaction {
  transactionId: string
  originalTransactionId: string
  bundleId: string
  productId: string
  purchaseDate: number
  /** When the subscription expires or renews; absent for anything that is not a subscription. */
  expiresDate: number | null
  environment: AppleEnvironment
  /** `PURCHASED`, `FAMILY_SHARED` or `ASSIGNED`, kept as Apple wrote it so a value Apple adds later is refused, not mapped. */
  inAppOwnershipType: string
  /** The UUID the app attached at purchase, or that Set App Account Token stamped since; absent when neither did. */
  appAccountToken: string | null
  /** Set when Apple refunded or revoked it. */
  revocationDate: number | null
  /**
   * True once the customer changed to another plan of the group before this one's end. Apple pays back the rest of it, so
   * it may carry a `revocationDate` too, but the next transaction replaced it: nobody asked for their money back.
   */
  isUpgraded: boolean
  /**
   * Apple's `offerType` when the transaction was bought with an offer: 1 an introductory offer (the free month), 2 a
   * promotional offer, 3 an offer code, 4 a win-back offer. Null when it was bought at the full price.
   */
  offerType: number | null
  signedDate: number
}

/** A subscription's renewal state as Apple's own answer describes it. */
export interface AppleRenewalInfo {
  originalTransactionId: string
  autoRenewStatus: 0 | 1
  autoRenewProductId: string | null
  gracePeriodExpiresDate: number | null
  isInBillingRetryPeriod: boolean
  signedDate: number
}

/** 1 active, 2 expired, 3 billing retry, 4 billing grace period, 5 revoked. */
export type AppleSubscriptionStatus = 1 | 2 | 3 | 4 | 5

export interface AppleLastTransaction {
  originalTransactionId: string
  status: AppleSubscriptionStatus
  transaction: AppleTransaction
  renewal: AppleRenewalInfo
}

export interface AppleSubscriptionStatuses {
  environment: AppleEnvironment
  bundleId: string
  /** Apple's numeric app id; Apple leaves it out of sandbox answers. */
  appAppleId: number | null
  groups: { subscriptionGroupIdentifier: string; lastTransactions: AppleLastTransaction[] }[]
}

/** One notification Apple sent, as its history records it (which is how it was sent, not necessarily how things are now). */
export interface AppleNotificationRecord {
  notificationUUID: string
  notificationType: string
  subtype: string | null
  signedDate: number
  bundleId: string | null
  environment: AppleEnvironment | null
  /** Absent for a notification about no one transaction, such as `TEST`. */
  originalTransactionId: string | null
}

export interface AppleNotificationHistoryQuery {
  /** UNIX milliseconds. Apple keeps 180 days in production and 30 in the sandbox. */
  startDate: number
  endDate: number
  /** Apple takes either this or `notificationType`, never both. */
  transactionId?: string
  notificationType?: string
  onlyFailures?: boolean
}

export interface AppleNotificationHistory {
  notifications: AppleNotificationRecord[]
  /** True when the page limit stopped the walk before Apple said there was nothing more. */
  truncated: boolean
}

export interface AppleTransactionHistoryQuery {
  /** Any transaction of the customer's: Apple answers all they bought in the app, not only that one's subscription. */
  transactionId: string
  /** UNIX milliseconds: only what was bought before it. */
  purchasedBefore: number
}

/** Which of Apple's hosts to ask. Left out, a transaction lookup tries production and then, on "not found", the sandbox. */
export interface AppleCallOptions {
  environment?: AppleEnvironment
}

export interface AppleStoreApi {
  getTransactionInfo(
    transactionId: string,
    options?: AppleCallOptions,
  ): Promise<AppleTransaction>
  getAllSubscriptionStatuses(
    transactionId: string,
    options?: AppleCallOptions,
  ): Promise<AppleSubscriptionStatuses>
  /**
   * The customer's subscription transactions, renewals included, each as it stands now: refunded and ended ones too, with
   * no notice of it needed. In no promised order, and all of them or an error.
   */
  getTransactionHistory(
    query: AppleTransactionHistoryQuery,
    options?: AppleCallOptions,
  ): Promise<AppleTransaction[]>
  getNotificationHistory(
    query: AppleNotificationHistoryQuery,
    options?: AppleCallOptions,
  ): Promise<AppleNotificationHistory>
  /** Apple's token for the test notification it is about to send. */
  requestTestNotification(options?: AppleCallOptions): Promise<string>
  /**
   * Stamps a subscription with the user's tag, replacing any it had. Takes the environment the transaction came from,
   * because Apple's "not found" here is not the code the production-then-sandbox rule reads.
   */
  setAppAccountToken(
    originalTransactionId: string,
    appAccountToken: string,
    environment: AppleEnvironment,
  ): Promise<void>
}

/**
 * Why a call to Apple gave no answer. Only `not_found` means Apple does not know the transaction, and only Apple's
 * own "transaction id not found" (404 with code 4040010) is that. Callers do not read the kind directly: they ask
 * `appleFailureOf`, which sorts every kind into "not found", "try again" or "refused".
 */
export type AppleErrorKind =
  | 'not_found'
  /** Apple refused our signed token (401): the key, key id, issuer id or bundle id is wrong. */
  | 'unauthorized'
  | 'rate_limited'
  /**
   * Apple answered 5xx, or one of the 404s its error list files under "Errors to retry" (account, app or original
   * transaction not found "but you can try again"), or the network failed before an answer.
   */
  | 'unavailable'
  | 'timeout'
  /** Apple refused the request itself (any other 4xx, a 404 other than 4040010 included). */
  | 'rejected'
  /** Apple's answer was not the shape its documentation gives. */
  | 'malformed'
  /** Apple's answer names another app, or another environment than the host that gave it. */
  | 'mismatch'

/**
 * What a failure means for the caller. `try_again` is never final: the purchase may be real and the caller answers
 * "later" (a 503), not "no". `not_found` is Apple saying it does not know the id in the environments asked; Apple
 * notes that it can rarely say so for an id it answered before, so a caller never takes away access already granted
 * on one `not_found` alone. `refused` is a fault on our side (settings, request) or an answer that cannot be trusted.
 */
export type AppleFailure = 'not_found' | 'try_again' | 'refused'

export class AppleApiError extends Error {
  readonly kind: AppleErrorKind
  /** Apple's HTTP status, or 0 when there was no answer. */
  readonly status: number
  /** Apple's numeric `errorCode`, when its answer carried one. */
  readonly errorCode: number | null
  /** On `rate_limited`: when Apple says to try again, UNIX milliseconds, from its `Retry-After` header. */
  readonly retryAt: number | null

  constructor(
    kind: AppleErrorKind,
    status: number,
    errorCode: number | null = null,
    retryAt: number | null = null,
  ) {
    // Fixed words only: the message ends up in logs, so it never carries a URL, a token or anything Apple sent.
    super(`Apple App Store Server API: ${kind} (${status}${errorCode === null ? '' : `, ${errorCode}`})`)
    this.name = 'AppleApiError'
    this.kind = kind
    this.status = status
    this.errorCode = errorCode
    this.retryAt = retryAt
  }
}

/** The meaning of an error from an Apple call. Anything that is not an `AppleApiError` is a bug and is thrown on. */
export function appleFailureOf(error: unknown): AppleFailure {
  if (!(error instanceof AppleApiError)) throw error
  switch (error.kind) {
    case 'not_found':
      return 'not_found'
    case 'unavailable':
    case 'timeout':
    case 'rate_limited':
      return 'try_again'
    case 'unauthorized':
    case 'rejected':
    case 'malformed':
    case 'mismatch':
      return 'refused'
  }
}

/** Apple's transaction ids are digit strings; checking that keeps anything else out of the request path. */
export function isAppleTransactionId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{1,64}$/.test(value)
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
