/**
 * What a notification may say about a waiting payment: what it would be saved as and whether one tap would add it, or
 * the one reason it needs a look. Worked out on the server from a list read, by the rules the review card uses
 * (`reviewReasons`), so the lock screen and the card's Add button answer the same question.
 *
 * The server knows less than the device: it does not see the rows the person typed by hand, a statement they have
 * settled, a monthly series they stopped on that device, or which payments the device holds. Whatever it cannot vouch
 * for may add a doubt here and never remove one, so each of those can only make the server ask for a look where the
 * card offers Add (docs/PUSH.md, "What the notification says").
 */
import { defaultBudgetMonth } from '../engine/dates'
import { cardBillOutcome, type CardBill } from './cardBill'
import { paymentDirection } from './direction'
import { bankMerchantName, reviewReasons, type ReviewReason } from './review'
import { messageDating, otherBudgetDays, paymentClock } from './reviewDates'
import type { SameQuestion } from './sameMoney'
import type { SeriesHint } from './seriesMatch'
import { NO_HINT, seriesToFill, usualPriceOf } from './seriesTap'
import type { Suggestion } from './suggestion'
import { cleanText } from './text'
import type { SuggestedType } from './types'

/** Why a payment needs a look, as a notification names it. An unknown type and an investment are told apart. */
export type NoticeReason =
  | Exclude<ReviewReason, 'own-money'>
  | 'pick-type'
  | 'check-type'
  | 'card-bill'
  | 'monthly'
  | 'monthly-in'
  | 'which-monthly'
  | 'which-monthly-in'
  | 'moved-account'

/**
 * Every reason, most pressing first. A notification names the first. The order is the one the review row picks its
 * note in (`reviewRowText.ts`): what must be settled before the payment can be added, then what is only missing or
 * new. "Same payment?" is not one of the row's notes (the row shows it as a question of its own), and is placed second
 * here because the person has to answer it before either payment can be added.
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
  'which-monthly',
  'which-monthly-in',
  'no-account',
  'moved-account',
  'other-price',
  'month-edge',
  'monthly',
  'monthly-in',
  'no-merchant',
  'no-category',
  'mixed-description',
  'new-spelling',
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
  /** The card the push showed, when it showed one. */
  card?: object | null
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
  /**
   * The name the review row shows: the monthly series that fills the payment, else the person's own name for the
   * merchant, else the merchant in the bank's text. Never a whole message.
   */
  name: string | null
  type: SuggestedType | null
  /** True for the one of two that may be one payment which a yes removes, so its money is not counted twice. */
  twice: boolean
  verdict: Verdict
}

/** The amount, type and account the person will see: the suggestion's where there is one. */
export function shown(p: ListedPayment) {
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

const NO_HISTORY = { description: null, categoryId: null, sightings: 0, settled: false, otherSpelling: false }

/**
 * What the person's earlier adds say of the merchant. Without a description the suggestion knows nothing of it, and
 * the rows typed by hand, which the device falls back to, are not read here.
 */
export function historyOf(s: Suggestion | null | undefined) {
  if (s?.description == null) return NO_HISTORY
  const { description, categoryId, sightings, settled } = s
  return { description, categoryId, sightings, settled, otherSpelling: s.otherSpelling === true }
}

/** The id when it is one still in use, else null. */
export const inUse = (
  id: number | null,
  known: { has: (id: number) => boolean },
): number | null => (id !== null && known.has(id) ? id : null)

const flagged = (
  s: Suggestion | null | undefined,
  reason: Suggestion['reasons'][number],
): boolean => s?.reasons.includes(reason) === true

/**
 * The fields a verdict reads, as the review form fills them when a monthly series names the payment (`seriesReading`
 * on the device): the series' type, and its account when the push named none and showed no card to ask about.
 */
function fieldsOf(
  p: ListedPayment,
  ctx: NoticeContext,
  hint: SeriesHint,
) {
  const pushed = shown(p)
  const history = historyOf(p.suggestion)
  const fill = seriesToFill(hint, history.description)
  const pushAccount = inUse(pushed.accountId, ctx.accounts)
  const fromSeries = fill !== null && pushAccount === null && p.card == null
  return {
    fill,
    history,
    amountCents: pushed.amountCents,
    type: fill ? fill.type : pushed.type,
    // The series' category is the form's to show: a fill always asks for a look, so only the history's can be saved.
    categoryId: inUse(history.categoryId, ctx.categories),
    accountId: fromSeries ? inUse(fill.accountId, ctx.accounts) : pushAccount,
  }
}

/** What the series says to look at, in the review row's words for it. Null when one tap is still the series' to allow. */
function seriesReason(
  hint: SeriesHint,
  filled: boolean,
  type: SuggestedType | null,
): NoticeReason | null {
  const moneyIn = paymentDirection(type) === 'in'
  if (hint.kind === 'choose') return moneyIn ? 'which-monthly-in' : 'which-monthly'
  if (hint.kind === 'moved') return 'moved-account'
  if (!filled) return null
  return moneyIn ? 'monthly-in' : 'monthly'
}

/** Every reason the payment needs a look, as the review card finds them once the series has filled its fields. */
function reasonsOf(
  p: ListedPayment,
  ctx: NoticeContext,
  hint: SeriesHint,
  fields: ReturnType<typeof fieldsOf>,
): Set<NoticeReason> {
  const { fill, history, type } = fields
  const merchant = merchantOf(p)
  const monthEdge = nearMonthEdge(p, ctx.rolloverDay)
  const found = reviewReasons({
    amountCents: fields.amountCents,
    currency: p.currency,
    hasMerchant: merchant !== null,
    categoryId: fields.categoryId,
    accountId: fields.accountId,
    suggestedType: type,
    sightings: history.sightings,
    settled: history.settled,
    otherSpelling: history.otherSpelling,
    otherPrice: usualPriceOf(hint) !== null,
    monthEdge,
    samePayment: p.samePayment != null,
    newShape: flagged(p.suggestion, 'new-shape'),
    amountRelearned: flagged(p.suggestion, 'amount-relearned'),
  }).map((reason) => asNoticeReason(reason, type))
  const reasons = new Set<NoticeReason>(found)
  const series = seriesReason(hint, fill !== null, type)
  if (series) reasons.add(series)
  // A fit that asks for nothing itself may be of a series the person stopped on a device, which the device does not
  // count: it must not be what keeps a card bill from being asked about.
  const bill = cardBillOutcome(p.cardBill ?? null, { fitsSeries: series !== null, edge: monthEdge })
  if (bill.kind !== 'none') reasons.add('card-bill')
  return reasons
}

/**
 * What a notification says of one waiting payment. Ready only when no rule of the review card that the server can
 * check finds a doubt: nothing points at a card's bill, and no monthly series (`hint`, from `matchPushesToSeries`)
 * names the payment otherwise, asks which of two it is, or is paid from another account.
 */
export function paymentNotice(
  p: ListedPayment,
  ctx: NoticeContext,
  hint: SeriesHint = NO_HINT,
): PaymentNotice {
  const fields = fieldsOf(p, ctx, hint)
  const found = reasonsOf(p, ctx, hint, fields)
  const reason = NOTICE_REASONS.find((r) => found.has(r))
  return {
    id: p.id,
    amountCents: fields.amountCents,
    currency: p.currency,
    name: fields.fill?.description ?? fields.history.description ?? merchantOf(p),
    type: fields.type,
    twice: p.samePayment?.stays === 'other',
    verdict:
      reason === undefined
        ? // No reason means `reviewReasons` found neither `own-money` nor `no-category`, and no series filled the
          // fields: a type one tap may add, and the person's own category, still in use.
          {
            ready: true,
            type: fields.type as ReadyType,
            category: ctx.categories.get(fields.categoryId as number) as string,
          }
        : { ready: false, reason },
  }
}
