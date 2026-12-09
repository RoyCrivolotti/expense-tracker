/** The payload the capture Worker encrypts for a device, as the service worker reads it (docs/PUSH.md). */

/**
 * What the sender says a payment would be saved as: its amount and name, and either that one tap would add it, with
 * its type and category, or the reason it needs a look. A sender that does not work this out leaves `ready` unset.
 */
export interface PaymentFacts {
  amountCents?: number | undefined
  currency?: string | undefined
  merchant?: string | null | undefined
  ready?: boolean | undefined
  type?: string | undefined
  category?: string | undefined
  reason?: string | undefined
  /** For a payment the bank announced (`reason` "announced"): the day it named, `YYYY-MM-DD`. */
  due?: string | undefined
}

export interface PaymentPayload extends PaymentFacts {
  kind: 'payment'
  id: string
  url: string
  /** The person's open count, for the app icon's badge. */
  open?: number | undefined
}

export interface SummaryPayload {
  kind: 'summary'
  url: string
  count: number
  totalCents?: number | undefined
  currency?: string | undefined
  open?: number | undefined
  /** How many of the open payments one tap would add, and how many need a look. Unset when the sender cannot say. */
  ready?: number | undefined
  look?: number | undefined
  outCents?: number | undefined
  inCents?: number | undefined
  /** The one open payment, when there is exactly one. */
  only?: PaymentFacts | undefined
  /** The payment that needs a look, when exactly one of several does. */
  lookOne?: PaymentFacts | undefined
}

export type PushPayload = PaymentPayload | SummaryPayload

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const optionalInt = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined)
const optionalText = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

function factsOf(v: Record<string, unknown>): PaymentFacts {
  return {
    amountCents: optionalInt(v.amountCents),
    currency: optionalText(v.currency),
    merchant: v.merchant === null ? null : optionalText(v.merchant),
    ready: typeof v.ready === 'boolean' ? v.ready : undefined,
    type: optionalText(v.type),
    category: optionalText(v.category),
    reason: optionalText(v.reason),
    due: isDay(v.due) ? v.due : undefined,
  }
}

const optionalFacts = (v: unknown): PaymentFacts | undefined => (isRecord(v) ? factsOf(v) : undefined)

/** The payload the sender encrypted, or null for anything that is not one: the notification then says the least. */
export function parsePayload(text: string | null): PushPayload | null {
  if (text === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.url !== 'string') return null
  const open = optionalInt(parsed.open)
  if (parsed.kind === 'payment' && typeof parsed.id === 'string') {
    return { kind: 'payment', id: parsed.id, url: parsed.url, ...factsOf(parsed), open }
  }
  if (parsed.kind === 'summary' && typeof parsed.count === 'number') {
    return {
      kind: 'summary',
      url: parsed.url,
      count: parsed.count,
      totalCents: optionalInt(parsed.totalCents),
      currency: optionalText(parsed.currency),
      open,
      ready: optionalInt(parsed.ready),
      look: optionalInt(parsed.look),
      outCents: optionalInt(parsed.outCents),
      inCents: optionalInt(parsed.inCents),
      only: optionalFacts(parsed.only),
      lookOne: optionalFacts(parsed.lookOne),
    }
  }
  return null
}
