/**
 * What a notification may say about a waiting payment: what it would be saved as and whether one tap would add it, or
 * the one reason it needs a look. Worked out on the server from a list read, by the rules the review card uses
 * (`reviewReasons`), so the lock screen and the card's Add button answer the same question.
 *
 * The server knows less than the device: it does not see the monthly series a payment may fit, the rows the person
 * typed by hand, or a statement they have settled. Each of those can only turn a payment the server calls ready into
 * one the card reviews, or the other way round for a merchant typed by hand, and the form shows the truth before
 * anything is saved (docs/PUSH.md, "What the notification says").
 */
import { defaultBudgetMonth } from '../engine/dates'
import { cardBillOutcome, type CardBill } from './cardBill'
import { bankMerchantName, reviewReasons, type ReviewReason } from './review'
import { messageDating, otherBudgetDays, paymentClock } from './reviewDates'
import type { SameQuestion } from './sameMoney'
import type { Suggestion } from './suggestion'
import { cleanText } from './text'
import { waitingTotals } from './totals'
import type { SuggestedType } from './types'

/** Why a payment needs a look, as a notification names it. An unknown type and an investment are told apart. */
export type NoticeReason = Exclude<ReviewReason, 'own-money'> | 'pick-type' | 'check-type' | 'card-bill'

/**
 * Every reason, most pressing first, in the order the review row picks its one note (`reviewRowText.ts`): what must
 * be settled before the payment can be added, then what is only missing or new. A notification names the first.
 */
export const NOTICE_REASONS: readonly NoticeReason[] = [
  'card-bill',
  'same-payment',
  'foreign',
  'no-amount',
  'zero-amount',
  'amount-relearned',
  'pick-type',
  'check-type',
  'no-account',
  'month-edge',
  'no-merchant',
  'no-category',
  'mixed-description',
  'new-merchant',
  'new-shape',
]

/** A waiting payment as a list read gives it. A `Recommendation` of the list is one. */
export interface ListedPayment {
  id: string
  accountId: number | null
  amountCents: number | null
  currency: string | null
  occurredAt: string
  localDate: string
  createdAt: string
  merchantRaw: string | null
  suggestedType: SuggestedType | null
  suggestion?: Suggestion | null
  named?: boolean
  cardBill?: CardBill | null
  samePayment?: SameQuestion | null
}

/** What the rules need of the person besides the list: which categories and accounts are in use, and the rollover day. */
export interface NoticeContext {
  /** The name of each category still in use, by id. */
  categories: ReadonlyMap<number, string>
  /** The accounts still in use. */
  accounts: ReadonlySet<number>
  rolloverDay: number
}

type ReadyType = 'expense' | 'income' | 'refund'

export type Verdict = { ready: true; type: ReadyType; category: string } | { ready: false; reason: NoticeReason }

/** One waiting payment as a notification shows it. */
export interface PaymentNotice {
  id: string
  /** The amount that would be saved: the one the wording taught the app to read, else the first reading. */
  amountCents: number | null
  currency: string | null
  /** The person's own name for the merchant, else the merchant in the bank's text. Never a whole message. */
  name: string | null
  type: SuggestedType | null
  /** True for the one of two that may be one payment which a yes removes, so its money is not counted twice. */
  twice: boolean
  verdict: Verdict
}

/** The amount, type and account the person will see: the suggestion's where there is one. */
function shown(p: ListedPayment) {
  const s = p.suggestion
  return s
    ? { amountCents: s.amountCents, type: s.type, accountId: s.accountId }
    : { amountCents: p.amountCents, type: p.suggestedType, accountId: p.accountId }
}

/**
 * Whether the bank might book the payment on a day that falls in another budget month, by the calendar and the
 * person's rollover day. The device also moves the open month on once its statements are settled, which can only
 * remove an edge found here, never add one.
 */
function nearMonthEdge(
  p: ListedPayment,
  rolloverDay: number,
): boolean {
  // A day the bank wrote is the day it books: no day either side of it is in question.
  if (messageDating(p.occurredAt, p.localDate)) return false
  const clock = paymentClock(p.occurredAt, p.localDate, p.createdAt)
  const monthOf = (day: string) => defaultBudgetMonth(day, rolloverDay)
  return otherBudgetDays(monthOf, p.localDate, clock.minuteOfDay, clock.arrivedDate).length > 0
}

const asNoticeReason = (
  reason: ReviewReason,
  type: SuggestedType | null,
): NoticeReason => (reason !== 'own-money' ? reason : type === null ? 'pick-type' : 'check-type')

/** The merchant in the bank's text, less its store numbers. Null for no text and for a whole message. */
const merchantOf = (p: ListedPayment): string | null =>
  p.merchantRaw === null || p.named !== true ? null : bankMerchantName(cleanText(p.merchantRaw))

/**
 * What the person's earlier adds say of the merchant. Without a description the suggestion knows nothing of it, and
 * the rows typed by hand, which the device falls back to, are not read here.
 */
function historyOf(s: Suggestion | null | undefined) {
  return s?.description != null
    ? { description: s.description, categoryId: s.categoryId, sightings: s.sightings, settled: s.settled }
    : { description: null, categoryId: null, sightings: 0, settled: false }
}

/** The id when it is one still in use, else null. */
const inUse = (
  id: number | null,
  known: { has: (id: number) => boolean },
): number | null => (id !== null && known.has(id) ? id : null)

const flagged = (
  s: Suggestion | null | undefined,
  reason: Suggestion['reasons'][number],
): boolean => s?.reasons.includes(reason) === true

/** What the list says of a payment, as the review card's rules read it, with the name it would be saved under. */
function readListed(
  p: ListedPayment,
  ctx: NoticeContext,
) {
  const { amountCents, type, accountId } = shown(p)
  const merchant = merchantOf(p)
  const history = historyOf(p.suggestion)
  return {
    amountCents,
    type,
    name: history.description ?? merchant,
    categoryId: inUse(history.categoryId, ctx.categories),
    monthEdge: nearMonthEdge(p, ctx.rolloverDay),
    facts: {
      amountCents,
      currency: p.currency,
      hasMerchant: merchant !== null,
      accountId: inUse(accountId, ctx.accounts),
      suggestedType: type,
      sightings: history.sightings,
      settled: history.settled,
      samePayment: p.samePayment != null,
      newShape: flagged(p.suggestion, 'new-shape'),
      amountRelearned: flagged(p.suggestion, 'amount-relearned'),
    },
  }
}

/**
 * What a notification says of one waiting payment. Ready only when no rule of the review card that the server can
 * check finds a doubt, and nothing points at a card's bill, whatever the device may know about a monthly series.
 */
export function paymentNotice(
  p: ListedPayment,
  ctx: NoticeContext,
): PaymentNotice {
  const { amountCents, type, name, categoryId, monthEdge, facts } = readListed(p, ctx)
  const found = new Set<NoticeReason>(
    reviewReasons({ ...facts, categoryId, monthEdge }).map((reason) => asNoticeReason(reason, type)),
  )
  if (cardBillOutcome(p.cardBill ?? null, { fitsSeries: false, edge: monthEdge }).kind !== 'none')
    found.add('card-bill')
  const reason = NOTICE_REASONS.find((r) => found.has(r))
  return {
    id: p.id,
    amountCents,
    currency: p.currency,
    name,
    type,
    twice: p.samePayment?.stays === 'other',
    verdict:
      reason === undefined
        ? // No reason means `reviewReasons` found neither `own-money` nor `no-category`: a type one tap may add, and a
          // category in use.
          { ready: true, type: type as ReadyType, category: ctx.categories.get(categoryId as number) as string }
        : { ready: false, reason },
  }
}

/** What a summary says of everything waiting. */
export interface NoticeSplit {
  ready: number
  look: number
  /** Money out and money in, by the rule the review card's totals use (`waitingTotals`). */
  outCents: number
  inCents: number
  /** The payment that needs a look, when exactly one does. */
  onlyLook: PaymentNotice | null
}

/** How the waiting payments split into ready and needing a look, and what they add up to each way. */
export function noticeSplit(notices: readonly PaymentNotice[]): NoticeSplit {
  const looks = notices.filter((n) => !n.verdict.ready)
  const twice = new Set(notices.filter((n) => n.twice).map((n) => n.id))
  const totals = waitingTotals(
    notices.map((n) => ({ id: n.id, amountCents: n.amountCents, currency: n.currency, suggestedType: n.type })),
    twice,
  )
  return {
    ready: notices.length - looks.length,
    look: looks.length,
    ...totals,
    onlyLook: looks.length === 1 ? (looks[0] ?? null) : null,
  }
}
