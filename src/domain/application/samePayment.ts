/** The person's answer to "Same payment?" (docs/CAPTURE-SAME-PAYMENT.md), about a waiting payment and one other item. */
import { merchantKeyOf } from '../capture/merchants'
import { carriedName } from '../capture/carriedName'
import { memoryOf } from '../capture/sameAnswers'
import { entryKey, whichStays, whyNotSame, type Money, type NotSame } from '../capture/sameMoney'
import type { Recommendation } from '../ports/captureRecommendations'
import type { CaptureRepository } from '../ports/captureRepository'
import type { AnsweredSame, SavedRow } from '../ports/captureSame'
import type { ExpenseRepository } from '../ports/expenseRepository'
import type { Transaction } from '../types'
import { learnAfterDecision, savedRow } from './recommendationLearning'
import { openOne, RECOMMENDATION_ID_PATTERN, type Decision } from './recommendationService'
import { ValidationError } from './validationError'

/** What the same and different routes were sent, checked: the other item, and both as the person saw them. */
export interface SameRequest {
  other: { payment: string } | { entry: number }
  seen: { amountCents: number; text: string | null; otherText: string | null }
  /** The row the payment was about to be saved as when it was held up for the entry, which the person may have changed. */
  saved?: SavedRow
}

const asObject = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError('Request body must be a JSON object, with seen as another')
  }
  return value as Record<string, unknown>
}

function textOf(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') throw new ValidationError('seen texts must be text or null')
  return value
}

function otherOf(
  { payment, entry }: Record<string, unknown>,
  id: string,
): SameRequest['other'] {
  if (entry === undefined && typeof payment === 'string' && RECOMMENDATION_ID_PATTERN.test(payment) && payment !== id) {
    return { payment }
  }
  if (payment === undefined && Number.isInteger(entry) && (entry as number) > 0) return { entry: entry as number }
  throw new ValidationError('Send either payment, the id of another recommendation, or entry, the id of a transaction')
}

function savedOf(value: unknown): Pick<SameRequest, 'saved'> {
  if (value === undefined) return {}
  const { date, type, amountCents } = asObject(value)
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
    throw new ValidationError('saved.date must be a day')
  }
  if (typeof type !== 'string' || !Number.isInteger(amountCents)) {
    throw new ValidationError('saved needs a type and whole cents')
  }
  return { saved: { date, type, amountCents: amountCents as number } }
}

/** `{ payment | entry, seen: { amountCents, text, otherText }, saved?: { date, type, amountCents } }`. */
export function parseSameRequest(
  body: unknown,
  id: string,
): SameRequest {
  const sent = asObject(body)
  const seen = asObject(sent.seen)
  if (!Number.isInteger(seen.amountCents)) throw new ValidationError('seen.amountCents must be whole cents')
  return {
    other: otherOf(sent, id),
    seen: {
      amountCents: seen.amountCents as number,
      text: textOf(seen.text),
      otherText: textOf(seen.otherText),
    },
    ...savedOf(sent.saved),
  }
}

/** The other item as it is now, whichever kind it is. */
type Other = { rec: Recommendation; entry?: undefined } | { rec?: undefined; entry: Transaction }

type Refused = { ok: false; reason: 'missing' | 'decided' | 'no-transaction' | 'changed' | 'card-bill' }

async function readOther(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  other: SameRequest['other'],
): Promise<{ ok: true; other: Other } | Refused> {
  if ('payment' in other) {
    const open = await openOne(captures, owner, other.payment)
    return open.ok ? { ok: true, other: { rec: open.rec } } : open
  }
  const entry = await expenses.getTransaction(owner, other.entry)
  return entry ? { ok: true, other: { entry } } : { ok: false, reason: 'no-transaction' }
}

const named = (r: Recommendation) => ({ merchantRaw: r.merchantRaw, named: merchantKeyOf(r.merchantRaw) !== null })

/** The answer as the store takes it, with both items as they were just read. */
function answerAbout(
  rec: Recommendation,
  { rec: payment, entry }: Other,
  answeredBy: string | null,
): Pick<AnsweredSame, 'payment' | 'other' | 'name'> {
  const asRead = (r: Recommendation) => ({ id: r.id, amountCents: r.amountCents, text: r.merchantRaw })
  if (payment) {
    return {
      payment: asRead(rec),
      other: { payment: asRead(payment) },
      name: carriedName(named(payment), named(rec)),
    }
  }
  const { id, amountCents, description } = entry
  return { payment: asRead(rec), other: { entry: { id, amountCents, text: description, answeredBy } }, name: null }
}

/** A waiting payment and the other item, as they are now and as the rule compares them. */
interface Pair {
  rec: Recommendation
  other: Other
  item: Money
  otherItem: Money
  why: NotSame | null
}

/** Both items, read again. Refused when either is gone, decided, or no longer what the person saw. */
async function readPair(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  { other: asked, seen, saved }: SameRequest,
): Promise<({ ok: true } & Pair) | Refused> {
  const open = await openOne(captures, owner, id)
  if (!open.ok) return open
  const read = await readOther(captures, expenses, owner, asked)
  if (!read.ok) return read
  const { other } = read
  const [otherKey, otherText, ids] = other.entry
    ? [entryKey(other.entry.id), other.entry.description, [id]]
    : [other.rec.id, other.rec.merchantRaw, [id, other.rec.id]]
  const { items, answers, cardBill } = saved
    ? await captures.moneyAsSaved(owner, id, saved)
    : await captures.moneyNear(owner, ids)
  if (cardBill) return { ok: false, reason: 'card-bill' }
  const item = items.find((m) => m.key === id)
  const otherItem = items.find((m) => m.key === otherKey)
  if (!item || !otherItem || item.amountCents !== seen.amountCents) return { ok: false, reason: 'changed' }
  if (open.rec.merchantRaw !== seen.text || otherText !== seen.otherText) return { ok: false, reason: 'changed' }
  const why = whyNotSame(item, otherItem, memoryOf(items, answers))
  // The question was on screen, so how often the two were asked about since does not matter.
  return { ok: true, rec: open.rec, other, item, otherItem, why: why === 'asked-twice' ? null : why }
}

/** Whether the question still holds, and a yes would remove the payment of the path, as the question said. */
const stillAsked = (
  { item, otherItem, why }: Pair,
  same: boolean,
) => why === null && (!same || whichStays(item, otherItem).stays === otherItem)

/**
 * Records a yes or a no. A yes takes the payment `id` off the list for good, so it happens only while both items are as
 * the person saw them, the rule still holds for the two, and `id` is the one the question said would go: anything else
 * is refused as changed, and the next list says what is true now. A no said again is as good as once.
 *
 * Only a yes with an entry typed by hand teaches anything, as linking the two does.
 */
export async function answerSame(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  same: boolean,
  request: SameRequest,
  now: Date,
): Promise<Decision | Refused> {
  const pair = await readPair(captures, expenses, owner, id, request)
  if (!pair.ok) return pair
  const { rec, other, otherItem } = pair
  if (pair.why === 'said-different' && !same) return { ok: true }
  if (!stillAsked(pair, same)) return { ok: false, reason: 'changed' }
  const answeredBy = otherItem.entry?.answeredBy ?? null
  const answered = { ...answerAbout(rec, other, answeredBy), same, at: now.toISOString() }
  if (!(await captures.answerSame(owner, answered))) return { ok: false, reason: 'changed' }
  if (same && other.entry && answeredBy === null) {
    await learnAfterDecision(captures, owner, rec, { kind: 'linked', saved: savedRow(other.entry) }, now)
  }
  return { ok: true }
}
