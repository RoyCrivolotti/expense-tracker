/**
 * What a notice posted in the App Store's name claims. Anyone can post one, and its signature is NOT checked, so
 * nothing here is a fact: it says which subscription to ask Apple about and how late the news is, and no more. What a
 * notice says about a renewal, a refund, a date or a product is left out of `ClaimedNotice` on purpose, so there is
 * nothing for a caller to believe. Only the notifications route imports this file (`appleNotice.test.ts` fails
 * otherwise); Apple's own answers are read by `applePayloads.ts`, which refuses a notice.
 */
import { base64urlDecode } from '../es256'
import { isAppleTransactionId, isUuid } from './appleStoreApi'

type Json = Record<string, unknown>

export interface ClaimedNotice {
  /** Apple's word for what happened, for the log alone; `OTHER` when it is not a word in Apple's form. */
  type: string
  /** For the log alone; null when it is not a UUID. */
  uuid: string | null
  /** When it says it was signed, UNIX milliseconds. May be any date at all, the future included. */
  signedDate: number
  bundleId: string | null
  /** The subscription it is about; null when it names none, as Apple's `TEST` does. */
  originalTransactionId: string | null
}

const TYPE_WORD = /^[A-Z][A-Z_]{0,39}$/

const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value)

/** The middle part of a three-part token as a JSON object, or null. */
function middlePart(token: unknown): Json | null {
  const parts = typeof token === 'string' ? token.split('.') : []
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) return null
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[1] as string)))
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** A whole number of milliseconds after 1970, however far off. */
const isMoment = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The id inside `data.signedTransactionInfo`: null when there is none, undefined when it cannot be read. */
function claimedId(data: Json): string | null | undefined {
  if (data.signedTransactionInfo === undefined || data.signedTransactionInfo === null) return null
  const id = middlePart(data.signedTransactionInfo)?.originalTransactionId
  return isAppleTransactionId(id) ? id : undefined
}

/** What the body of a posted notice claims, or null when it is not a notice in Apple's shape. */
export function claimedByNotice(body: unknown): ClaimedNotice | null {
  const payload = isObject(body) ? middlePart(body.signedPayload) : null
  if (payload === null) return null
  const { notificationType: type, notificationUUID: uuid, signedDate } = payload
  if (typeof type !== 'string' || !isMoment(signedDate)) return null
  // Apple leaves `data` out of the types that are about no one transaction.
  const data = payload.data ?? {}
  if (!isObject(data)) return null
  const originalTransactionId = claimedId(data)
  if (originalTransactionId === undefined) return null
  return {
    type: TYPE_WORD.test(type) ? type : 'OTHER',
    uuid: isUuid(uuid) ? uuid : null,
    signedDate,
    bundleId: typeof data.bundleId === 'string' ? data.bundleId : null,
    originalTransactionId,
  }
}
