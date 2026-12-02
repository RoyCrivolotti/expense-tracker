/**
 * The person's answer to "is this a card bill?" (docs/CAPTURE-REVIEW.md, "A card's bill"). Neither answer teaches the
 * push's wording anything, as "Dismiss duplicate" does not: the template's accepts, dismissals and streak stay as they
 * were, and no merchant is voted for.
 */
import { paymentDirection } from '../capture/direction'
import { mayAnswerBoth } from '../capture/duplicate'
import { storedSlots } from '../capture/learn'
import { MAX_MERCHANT_KEY, merchantKeyOf } from '../capture/merchants'
import { shownType } from '../capture/cardBill'
import type { SuggestedType } from '../capture/types'
import { parseIsoDate } from '../engine/dates'
import type { RememberedCardBill } from '../ports/captureCardBills'
import type { Recommendation } from '../ports/captureRecommendations'
import type { CaptureRepository } from '../ports/captureRepository'
import { suggestionAgain } from './recommendationLearning'
import { openOne, pushOf, RECOMMENDATION_ID_PATTERN, type Decision } from './recommendationService'
import { ValidationError } from './validationError'

/** The most other payments one decision may take with it: a bill said twice, and a notice or two beside it. */
export const MAX_CARD_BILL_WITH = 10

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** What the card-bill route was sent, checked. */
export interface CardBillRequest {
  accountId: number
  /** The statement to mark paid, or null to remove the payments with no statement written. */
  statement: { yearMonth: string; paidOn: string } | null
  with: string[]
}

function statementOf(body: Record<string, unknown>): CardBillRequest['statement'] {
  const { yearMonth, paidOn } = body
  if ((yearMonth ?? null) === null && (paidOn ?? null) === null) return null
  if (typeof yearMonth !== 'string' || !YEAR_MONTH.test(yearMonth)) {
    throw new ValidationError('yearMonth must be YYYY-MM, sent with paidOn')
  }
  const day = typeof paidOn === 'string' ? parseIsoDate(paidOn) : null
  if (day === null) throw new ValidationError('paidOn must be YYYY-MM-DD, sent with yearMonth')
  return { yearMonth, paidOn: day }
}

function withOf(
  value: unknown,
  id: string,
): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_CARD_BILL_WITH) {
    throw new ValidationError(`with must be a list of at most ${MAX_CARD_BILL_WITH} recommendation ids`)
  }
  const ids = value.map((v) => {
    if (typeof v !== 'string' || !RECOMMENDATION_ID_PATTERN.test(v)) {
      throw new ValidationError('with must hold recommendation ids')
    }
    return v
  })
  if (new Set([id, ...ids]).size !== ids.length + 1) throw new ValidationError('with must not repeat an id')
  return ids
}

/** `{ accountId, yearMonth?, paidOn?, with? }`: the statement is written only when both its fields are sent. */
export function parseCardBillRequest(
  body: unknown,
  id: string,
): CardBillRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object')
  }
  const b = body as Record<string, unknown>
  if (!Number.isInteger(b.accountId) || (b.accountId as number) <= 0) {
    throw new ValidationError('accountId must be a positive whole number')
  }
  return { accountId: b.accountId as number, statement: statementOf(b), with: withOf(b.with, id) }
}

/** Why a card bill was refused, beyond the payment being gone or decided. */
export type CardBillRefusal = 'no-account' | 'not-deferred' | 'not-money-out'

/**
 * The type the list shows a payment with (`shownType`): its suggestion worked out again as the list works it out, the
 * pushes joined to it included, or its own type when no push made it.
 */
async function listedType(
  captures: CaptureRepository,
  owner: string,
  rec: Recommendation,
): Promise<SuggestedType | null> {
  const event = await captures.eventOfRecommendation(owner, rec.id)
  const suggestion = event ? suggestionAgain(rec, event, storedSlots(event.slots), []) : null
  return shownType({ suggestedType: rec.suggestedType, suggestion })
}

/**
 * The merchants a card bill remembers: the payment's own, and that of another payment only when it is the same bill
 * said twice, an announcement and its charge (`mayAnswerBoth`, the rule "Dismiss duplicate" checks). A payment ticked
 * only because it has the same amount teaches nothing: remembering it would make its sender one tap from then on.
 */
function keysToRemember(
  rec: Recommendation,
  others: readonly Recommendation[],
): string[] {
  const tied = others.filter((o) => mayAnswerBoth(pushOf(rec), pushOf(o)))
  return [...new Set([rec, ...tied].flatMap((r) => merchantKeyOf(r.merchantRaw) ?? []))]
}

/**
 * Marks a waiting payment as a deferred card's bill: the statement paid when one is named, the payment and the others
 * in `with` dismissed with the outcome `card-bill`, and its merchant remembered as that card's bill (`keysToRemember`),
 * all in one batch. Every payment must be the person's and open, the others money out as the list shows them, and the card the person's own
 * deferred card; one that is not open, or a card that stopped being deferred, is caught by the batch itself, which
 * then writes nothing. Nothing marks a statement paid but this request.
 */
export async function markCardBill(
  captures: CaptureRepository,
  owner: string,
  id: string,
  request: CardBillRequest,
  now: Date,
): Promise<Decision | { ok: false; reason: CardBillRefusal }> {
  const open = await openOne(captures, owner, id)
  if (!open.ok) return open
  const settlement = await captures.accountSettlement(owner, request.accountId)
  if (settlement === null) return { ok: false, reason: 'no-account' }
  if (settlement !== 'deferred') return { ok: false, reason: 'not-deferred' }
  const found = await Promise.all(request.with.map((other) => captures.getRecommendation(owner, other)))
  const others = found.filter((o): o is Recommendation => o !== null)
  if (others.length < found.length) return { ok: false, reason: 'missing' }
  const types = await Promise.all(others.map((o) => listedType(captures, owner, o)))
  if (types.some((t) => paymentDirection(t) === 'in')) return { ok: false, reason: 'not-money-out' }
  const marked = await captures.markCardBill(owner, {
    ids: [id, ...request.with],
    accountId: request.accountId,
    statement: request.statement,
    keys: keysToRemember(open.rec, others),
    at: now.toISOString(),
  })
  return marked ? { ok: true } : { ok: false, reason: 'decided' }
}

/**
 * The person says a waiting payment is not a card bill. It stays waiting, and neither the name nor the amount asks
 * about it again: the payment is marked, and a named merchant gets a no, so its later payments are not asked about
 * either.
 */
export async function markNotCardBill(
  captures: CaptureRepository,
  owner: string,
  id: string,
  now: Date,
): Promise<Decision> {
  const open = await openOne(captures, owner, id)
  if (!open.ok) return open
  const marked = await captures.markNotCardBill(owner, id, merchantKeyOf(open.rec.merchantRaw), now.toISOString())
  return marked ? { ok: true } : { ok: false, reason: 'decided' }
}

/** The person's remembered answers, for Settings. */
export async function listCardBillAnswers(
  captures: CaptureRepository,
  owner: string,
): Promise<{ cardBills: RememberedCardBill[] }> {
  return { cardBills: await captures.listCardBillAnswers(owner) }
}

/** `{ key }`: a merchant key as the list gave it. */
function keyOf(body: unknown): string {
  const key = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { key?: unknown }).key : null
  if (typeof key !== 'string' || key.length < 1 || key.length > MAX_MERCHANT_KEY) {
    throw new ValidationError(`key must be a merchant key of 1 to ${MAX_MERCHANT_KEY} characters`)
  }
  return key
}

/**
 * Forgets the person's answer for a sender, so its next payment is asked about as if never answered. Only the
 * remembered answer goes: a statement marked paid stays paid, a decided payment stays decided, and a waiting payment the
 * person marked "not a card bill" keeps that mark. False when the person had no answer for the key.
 */
export function forgetCardBillAnswer(
  captures: CaptureRepository,
  owner: string,
  body: unknown,
): Promise<boolean> {
  return captures.forgetCardBillAnswer(owner, keyOf(body))
}
