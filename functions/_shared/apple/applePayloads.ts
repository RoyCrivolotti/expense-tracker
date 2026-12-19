/**
 * Reading the answers of Apple's App Store Server API. The signed payloads inside them are read WITHOUT checking their
 * signature. That is safe only for an answer to a request this server made itself, over TLS, to Apple's own host: TLS
 * is what proves Apple wrote it. Anything else (a body the app sent, a notification posted to a public route) would be
 * believed whoever wrote it. So each export takes a whole endpoint answer, not a signed payload, and only the client
 * imports this file (`appleAnswers.test.ts` fails otherwise).
 */
import { base64urlDecode } from '../es256'
import { AppleApiError } from './appleStoreApi'
import type {
  AppleEnvironment,
  AppleLastTransaction,
  AppleNotificationRecord,
  AppleRenewalInfo,
  AppleSubscriptionStatus,
  AppleSubscriptionStatuses,
  AppleTransaction,
} from './appleStoreApi'

type Json = Record<string, unknown>

/** Who was asked: every answer is checked against the host that gave it and this app before anything is returned. */
export interface AppleAnswerSource {
  host: AppleEnvironment
  bundleId: string
  /** The app's numeric id when the settings name it; production answers that carry one must match. */
  appAppleId: number | null
}

const malformed = (): never => {
  throw new AppleApiError('malformed', 200)
}

const mismatch = (): never => {
  throw new AppleApiError('mismatch', 200)
}

function unverifiedJwsPayload(jws: unknown): Json {
  if (typeof jws !== 'string') return malformed()
  const parts = jws.split('.')
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1] ?? '')) return malformed()
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[1] as string)))
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Json
  } catch {
    // Not base64url or not JSON: the same refusal as any other shape Apple does not document.
  }
  return malformed()
}

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : malformed()
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : malformed()
}

function text(value: unknown): string {
  return typeof value === 'string' && value !== '' ? value : malformed()
}

function optionalText(value: unknown): string | null {
  return value === undefined || value === null ? null : text(value)
}

/** Apple's dates are whole UNIX milliseconds. */
function time(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : malformed()
}

function optionalTime(value: unknown): number | null {
  return value === undefined || value === null ? null : time(value)
}

/**
 * Apple's offer kinds are small whole numbers, and one it adds later is kept as it is. Anything else is read as no
 * offer rather than refusing the whole answer: the offer only names the state (a free month or paid), never decides
 * access, and a person who paid is not to wait on a label.
 */
function optionalOfferType(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/** The environment an answer names, which must be the host's. */
function sameEnvironment(
  value: unknown,
  from: AppleAnswerSource,
): AppleEnvironment {
  if (value !== 'Production' && value !== 'Sandbox') return malformed()
  return value === from.host ? value : mismatch()
}

function sameBundle(
  value: unknown,
  from: AppleAnswerSource,
): string {
  return text(value) === from.bundleId ? from.bundleId : mismatch()
}

function transaction(
  jws: unknown,
  from: AppleAnswerSource,
): AppleTransaction {
  const p = unverifiedJwsPayload(jws)
  const expiresDate = optionalTime(p.expiresDate)
  // A subscription always has an end; read as null it would look like one that never ends.
  if (p.type === 'Auto-Renewable Subscription' && expiresDate === null) return malformed()
  return {
    transactionId: text(p.transactionId),
    originalTransactionId: text(p.originalTransactionId),
    bundleId: sameBundle(p.bundleId, from),
    productId: text(p.productId),
    purchaseDate: time(p.purchaseDate),
    expiresDate,
    environment: sameEnvironment(p.environment, from),
    inAppOwnershipType: text(p.inAppOwnershipType),
    appAccountToken: optionalText(p.appAccountToken),
    revocationDate: optionalTime(p.revocationDate),
    isUpgraded: p.isUpgraded === true,
    offerType: optionalOfferType(p.offerType),
    signedDate: time(p.signedDate),
  }
}

function renewal(
  jws: unknown,
  from: AppleAnswerSource,
): AppleRenewalInfo {
  const p = unverifiedJwsPayload(jws)
  if (p.environment !== undefined) sameEnvironment(p.environment, from)
  const autoRenew = p.autoRenewStatus
  return {
    originalTransactionId: text(p.originalTransactionId),
    autoRenewStatus: autoRenew === 0 || autoRenew === 1 ? autoRenew : malformed(),
    autoRenewProductId: optionalText(p.autoRenewProductId),
    gracePeriodExpiresDate: optionalTime(p.gracePeriodExpiresDate),
    isInBillingRetryPeriod: p.isInBillingRetryPeriod === true,
    signedDate: time(p.signedDate),
  }
}

function subscriptionStatus(value: unknown): AppleSubscriptionStatus {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : malformed()
}

function lastTransaction(
  entry: unknown,
  from: AppleAnswerSource,
): AppleLastTransaction {
  const row = object(entry)
  return {
    originalTransactionId: text(row.originalTransactionId),
    status: subscriptionStatus(row.status),
    transaction: transaction(row.signedTransactionInfo, from),
    renewal: renewal(row.signedRenewalInfo, from),
  }
}

/** Get Transaction Info's answer. */
export function transactionInfoFromAppleAnswer(
  answer: unknown,
  from: AppleAnswerSource,
): AppleTransaction {
  return transaction(object(answer).signedTransactionInfo, from)
}

/** Get All Subscription Statuses' answer. */
export function subscriptionStatusesFromAppleAnswer(
  answer: unknown,
  from: AppleAnswerSource,
): AppleSubscriptionStatuses {
  const body = object(answer)
  const appAppleId = body.appAppleId
  if (appAppleId !== undefined && from.appAppleId !== null && appAppleId !== from.appAppleId) return mismatch()
  return {
    environment: sameEnvironment(body.environment, from),
    bundleId: sameBundle(body.bundleId, from),
    appAppleId: typeof appAppleId === 'number' && Number.isSafeInteger(appAppleId) ? appAppleId : null,
    groups: list(body.data).map((item) => {
      const group = object(item)
      return {
        subscriptionGroupIdentifier: text(group.subscriptionGroupIdentifier),
        lastTransactions: list(group.lastTransactions).map((entry) => lastTransaction(entry, from)),
      }
    }),
  }
}

/** One page of Get Transaction History's answer. */
export function transactionHistoryPageFromAppleAnswer(
  answer: unknown,
  from: AppleAnswerSource,
): { transactions: AppleTransaction[]; nextPage: string | null } {
  const body = object(answer)
  sameEnvironment(body.environment, from)
  sameBundle(body.bundleId, from)
  return {
    transactions: list(body.signedTransactions).map((jws) => transaction(jws, from)),
    nextPage: body.hasMore === true ? text(body.revision) : null,
  }
}

function notification(
  item: unknown,
  from: AppleAnswerSource,
): AppleNotificationRecord {
  const p = unverifiedJwsPayload(object(item).signedPayload)
  const data = p.data === undefined ? {} : object(p.data)
  const signedTransaction = data.signedTransactionInfo
  return {
    notificationUUID: text(p.notificationUUID),
    notificationType: text(p.notificationType),
    subtype: optionalText(p.subtype),
    signedDate: time(p.signedDate),
    bundleId: data.bundleId === undefined ? null : sameBundle(data.bundleId, from),
    environment: data.environment === undefined ? null : sameEnvironment(data.environment, from),
    originalTransactionId:
      signedTransaction === undefined ? null : transaction(signedTransaction, from).originalTransactionId,
  }
}

/** One page of Get Notification History's answer: how the notifications were sent, not how things are now. */
export function notificationHistoryPageFromAppleAnswer(
  answer: unknown,
  from: AppleAnswerSource,
): { notifications: AppleNotificationRecord[]; nextPage: string | null } {
  const body = object(answer)
  return {
    notifications: list(body.notificationHistory).map((item) => notification(item, from)),
    nextPage: body.hasMore === true ? text(body.paginationToken) : null,
  }
}

/** Request a Test Notification's answer. */
export function testNotificationTokenFromAppleAnswer(answer: unknown): string {
  return text(object(answer).testNotificationToken)
}
