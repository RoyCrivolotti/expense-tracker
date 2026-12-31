import type { NewTransaction } from '#src/data/dataSource.ts'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { CardBillOutcome } from '#src/domain/capture/cardBill.ts'
import type { SeriesHint } from '#src/domain/capture/seriesMatch.ts'
import { mayTap, usualPriceOf } from '#src/domain/capture/seriesTap.ts'
import { cleanText } from '#src/domain/capture/text.ts'
import { bankMerchantName } from '#src/domain/capture/merchantKey.ts'
import { reviewReasons, type MerchantIndex, type ReviewReason } from '#src/domain/capture/review.ts'
import {
  isAnnounced,
  messageDating,
  otherBudgetDays,
  paymentClock,
  type MessageDating,
  type PaymentClock,
} from '#src/domain/capture/reviewDates.ts'
import type { TxnType } from '#src/types.ts'
import type { SeedCard, SeedNames, TransactionSeed } from '../actions'
import { suggestBudgetMonth } from '../components/transactionFormState'
import { cardBillOutcomeOf } from './reviewCardBill'
import { namesToOffer } from './reviewNames'
import { messageDateNotice, monthEdgeNotice } from './reviewNotice'
import type { ExpenseModel } from '../expenseModel'
import { historyOf, taught } from './reviewReading'
import { NO_HINT, seriesReading } from './reviewSeries'

/** The seven things a payment becomes, worked out from the push and the person's own history. Never stored. */
export interface ReviewView {
  rec: RecommendationInfo
  /** The card to ask about: the push showed one and it is not linked to an account that exists. */
  askCard: { source: string; digits: string } | null
  type: TxnType | null
  amountCents: number | null
  /**
   * The person's own description for the merchant, from the server's memory of what they added it with, else from the
   * rows the app holds; else the merchant in the bank's text. Empty when nothing names the payment.
   */
  description: string
  /**
   * True when nothing names the payment: no history, no series, and the bank's text is not a merchant but a whole
   * message (`merchantKeyOf`), which is never shown as a name.
   */
  unnamed: boolean
  /** True when the description is how the person named this merchant before, not the bank's own text. */
  fromHistory: boolean
  categoryId: number | null
  categoryName: string | null
  accountId: number | null
  accountName: string | null
  date: string
  /** `HH:MM` on the phone's clock, or null when the phone's offset is unknown. */
  time: string | null
  budgetMonth: string
  /** The phone's own clock for the payment and its push. */
  clock: PaymentClock
  /** When the push arrived, if its words dated the payment another day. Null when the date is the arrival's. */
  fromMessage: MessageDating | null
  /** Days the bank might book it on that would be another budget month. Empty unless near an edge. */
  edgeDays: string[]
  /** The budget month the first of those days falls in, or null without one. */
  edgeMonth: string | null
  reasons: ReviewReason[]
  /** True only when nothing is in doubt, so one tap may add it. */
  oneTap: boolean
  /** True when a monthly series named the payment and filled its fields. */
  filled: boolean
  /** The monthly series the payment may be, or null when none fits. A hint for the person, never a decision. */
  hint: Exclude<SeriesHint, { kind: 'none' }> | null
  /**
   * The account the hinted series is paid from, named when the fields would not show it: a series on another account
   * than the push's, or a push that named no account. Null otherwise.
   */
  hintAccount: string | null
  /**
   * What the monthly charge the description names usually costs, when this payment costs something else (the
   * `other-price` reason). Null otherwise.
   */
  usualCents: number | null
  /** The names the payment could go under, for the form to offer, when there are two or more (`namesToOffer`). */
  names: SeedNames | null
  /**
   * Whether it may be a deferred card's monthly bill, and what the review does about it. Anything but `none` means the
   * payment is never added by a tap: added, it would count the card's purchases twice.
   */
  cardBill: CardBillOutcome
}

/**
 * The merchant in the bank's text, less its store numbers, or null when the text is not a merchant. The server says
 * which it is (`named`), by the one rule that also keeps a whole message out of the merchant memory (`merchantKeyOf`):
 * text that shows an amount with its currency is a message, whatever the bank's wording, and is never a name. Reading
 * the text here would bring the message parser into the app for one answer the list already has.
 */
function merchantIn(rec: RecommendationInfo): string | null {
  return rec.merchantRaw === null || rec.named === false ? null : bankMerchantName(cleanText(rec.merchantRaw))
}

/** When the payment happened and which budget month that is, with the days that could move it to another. */
function datingOf(
  rec: RecommendationInfo,
  model: ExpenseModel,
) {
  const clock = paymentClock(rec.occurredAt, rec.localDate, rec.createdAt)
  const monthOf = (day: string) => suggestBudgetMonth(model, day)
  const fromMessage = messageDating(rec.occurredAt, rec.localDate)
  // A day the bank wrote is the day it books: no day either side of it is in question.
  const edgeDays = fromMessage ? [] : otherBudgetDays(monthOf, rec.localDate, clock.minuteOfDay, clock.arrivedDate)
  return {
    date: rec.localDate,
    time: clock.time,
    budgetMonth: monthOf(rec.localDate),
    clock,
    fromMessage,
    edgeDays,
    edgeMonth: edgeDays[0] === undefined ? null : monthOf(edgeDays[0]),
  }
}

/** A payment that fits a monthly series is that bill, and one near a budget month edge needs its paid day looked at. */
const cardBillOf = (
  rec: RecommendationInfo,
  hint: SeriesHint,
  edgeDays: readonly string[],
) => cardBillOutcomeOf(rec.cardBill, { fitsSeries: hint.kind !== 'none', edge: edgeDays.length > 0 })

/** What a series' name answers: a bank text never seen or seen once, seen only under another spelling, or no merchant at all. */
const NAMED_BY_SERIES: ReadonlySet<ReviewReason> = new Set([
  'new-merchant',
  'still-learning',
  'saved-once',
  'new-spelling',
  'no-merchant',
])

/**
 * Works out what a recommendation would become and whether one tap may add it. A `hint` naming a series fills the
 * description, category and type from it, and the account too when the push named none and has no card to ask about.
 * A filled payment always goes through review: the first time a bank text is matched, nothing is added by one tap.
 */
export function describeRecommendation(
  rec: RecommendationInfo,
  model: ExpenseModel,
  merchants: MerchantIndex,
  hint: SeriesHint = NO_HINT,
): ReviewView {
  const bankText = rec.merchantRaw === null ? null : cleanText(rec.merchantRaw)
  const merchant = merchantIn(rec)
  const history = historyOf(rec, merchants, bankText)
  const pushed = taught(rec)
  const { amountCents, newShape, amountRelearned } = pushed
  const { fill, type, refs, askCard, ...hinted } = seriesReading(hint, history, pushed, rec, model)
  const dated = datingOf(rec, model)
  const found = reviewReasons({
    amountCents,
    currency: rec.currency,
    hasMerchant: merchant !== null,
    categoryId: refs.categoryId,
    accountId: refs.accountId,
    suggestedType: type,
    sightings: history.sightings,
    settled: history.settled,
    otherSpelling: history.otherSpelling === true,
    savedOnce: history.savedOnce === true,
    manyNames: history.manyNames === true,
    otherPrice: usualPriceOf(hint) !== null,
    monthEdge: dated.edgeDays.length > 0,
    samePayment: rec.samePayment != null,
    newShape,
    amountRelearned,
    announced: isAnnounced(rec.occurredAt, rec.localDate),
  })
  // A bank text seen for the first time is no news once a series has named the payment: the hint says what it is.
  const reasons = fill ? found.filter((r) => !NAMED_BY_SERIES.has(r)) : found
  const description = fill?.description ?? history.label ?? merchant ?? ''
  const cardBill = cardBillOf(rec, hint, dated.edgeDays)
  return {
    rec,
    askCard,
    type,
    amountCents,
    description,
    unnamed: description === '',
    filled: !!fill,
    fromHistory: !fill && history.label !== null,
    ...refs,
    ...dated,
    reasons,
    oneTap: reasons.length === 0 && !fill && mayTap(hint, cardBill),
    ...hinted,
    usualCents: usualPriceOf(hint),
    names: namesToOffer(rec.suggestion, hinted.hint, model),
    cardBill,
  }
}

const noticeOf = (view: ReviewView) => {
  const notice = monthEdgeNotice(view) ?? messageDateNotice(view)
  return notice ? { notice } : {}
}

/** The one series the fields were filled from, if any. Two series fill nothing. */
const seriesOf = (view: ReviewView) =>
  view.hint && view.hint.kind !== 'choose' ? { fromSeries: view.hint.series.seriesKey } : {}

/** What the add form opens with. Nothing the push could not say is filled in, and the form shows the rest. */
export function seedOf(
  view: ReviewView,
  remember?: SeedCard['remember'],
): TransactionSeed {
  const foreign = view.reasons.includes('foreign')
  return {
    recommendationId: view.rec.id,
    date: view.date,
    budgetMonth: view.budgetMonth,
    // Cents in another currency are not euros: the person types what the bank charged.
    ...(view.amountCents !== null && !foreign ? { amountCents: view.amountCents } : {}),
    ...(view.type ? { type: view.type } : {}),
    // How the person typed this merchant before, else the bank's own text without its store number.
    ...(view.description ? { description: view.description } : {}),
    // 0 is the form's "nothing chosen" sentinel: a card to ask about starts with no account rather than a default.
    ...(view.accountId !== null ? { accountId: view.accountId } : view.askCard && remember ? { accountId: 0 } : {}),
    // Same sentinel for the category: without a suggestion the form would open on its first category, and one tap
    // would file the payment under a category nobody chose.
    categoryId: view.categoryId ?? 0,
    ...noticeOf(view),
    ...seriesOf(view),
    ...(view.names ? { names: view.names } : {}),
    ...(view.askCard && remember
      ? {
          card: {
            ...view.askCard,
            answer: { accountId: null, remember: true },
            unanswered: `Choose the account for the number ending ${view.askCard.digits} first`,
            remember,
          },
        }
      : {}),
  }
}

/** The transaction one tap adds. Null unless one tap is allowed, so a caller cannot add a payment in doubt. */
export function transactionOf(view: ReviewView): NewTransaction | null {
  const { type, amountCents, accountId, categoryId } = view
  if (
    !view.oneTap ||
    type === null ||
    type === 'investment' ||
    type === 'refund' ||
    amountCents === null ||
    accountId === null ||
    categoryId === null
  )
    return null
  return {
    date: view.date,
    budgetMonth: view.budgetMonth,
    description: view.description,
    accountId,
    categoryId,
    type,
    amountCents,
    cancelled: false,
    flagId: null,
  }
}
