import { base64urlDecode } from '../es256'
import { AppleApiError } from './appleStoreApi'
import type {
  AppleEnvironment,
  AppleNotificationRecord,
  AppleRenewalInfo,
  AppleSubscriptionStatus,
  AppleTransaction,
} from './appleStoreApi'

type Json = Record<string, unknown>

const malformed = (): never => {
  throw new AppleApiError('malformed', 200)
}

/**
 * The middle part of a JWS, read WITHOUT checking its signature. That is safe only for a JWS that arrived inside the
 * answer to a request this server made itself, over TLS, to Apple's own host: TLS is what proves Apple wrote it. Used
 * on anything else (a body the app sent, a notification posted to a public route) it would believe whoever posted it.
 */
export function readJwsPayloadWithoutVerifying(jws: unknown): Json {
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

export function asObject(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : malformed()
}

export function text(value: unknown): string {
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

export function environment(value: unknown): AppleEnvironment {
  return value === 'Production' || value === 'Sandbox' ? value : malformed()
}

export function parseTransaction(jws: unknown): AppleTransaction {
  const p = readJwsPayloadWithoutVerifying(jws)
  return {
    transactionId: text(p.transactionId),
    originalTransactionId: text(p.originalTransactionId),
    bundleId: text(p.bundleId),
    productId: text(p.productId),
    purchaseDate: time(p.purchaseDate),
    expiresDate: optionalTime(p.expiresDate),
    environment: environment(p.environment),
    inAppOwnershipType: text(p.inAppOwnershipType),
    appAccountToken: optionalText(p.appAccountToken),
    revocationDate: optionalTime(p.revocationDate),
    signedDate: time(p.signedDate),
  }
}

export function parseRenewal(jws: unknown): AppleRenewalInfo {
  const p = readJwsPayloadWithoutVerifying(jws)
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

export function subscriptionStatus(value: unknown): AppleSubscriptionStatus {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : malformed()
}

/** A notification from Apple's history. Its fields describe it as Apple sent it, so nothing here is a current fact. */
export function parseNotification(signedPayload: unknown): AppleNotificationRecord {
  const p = readJwsPayloadWithoutVerifying(signedPayload)
  const data = p.data === undefined ? {} : asObject(p.data)
  const signedTransaction = data.signedTransactionInfo
  return {
    notificationUUID: text(p.notificationUUID),
    notificationType: text(p.notificationType),
    subtype: optionalText(p.subtype),
    signedDate: time(p.signedDate),
    bundleId: optionalText(data.bundleId),
    environment: data.environment === undefined ? null : environment(data.environment),
    originalTransactionId:
      signedTransaction === undefined
        ? null
        : text(readJwsPayloadWithoutVerifying(signedTransaction).originalTransactionId),
  }
}
