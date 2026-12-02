import {
  cardBillOutcome,
  MAX_CARD_BILL_WITH,
  nearTotal,
  type CardBill,
  type CardBillCard,
  type CardBillOutcome,
} from '#src/domain/capture/cardBill.ts'
import { dayGap } from '#src/domain/capture/duplicate.ts'
import { formatCents, type MoneyFormat } from '#src/engine/money.ts'
import type { CardBillMarking } from '#src/data/recommendationDecisionsApi.ts'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { shortDayLabel } from '../format'
import { monthName } from './cardBillText'
import type { ReviewView } from './reviewFields'
import type { PairSide } from './reviewWhy'

/** How many days either side of a payment another payment of the same amount may be the same bill said again. */
export const SAME_BILL_DAYS = 3

const NONE: CardBillOutcome = { kind: 'none' }

/**
 * What the review does about a payment that may be a card's bill. The one reader of the list's signals: the guards
 * (money left, a monthly series, a budget-month edge) are all applied in `cardBillOutcome`.
 */
export function cardBillOutcomeOf(
  bill: CardBill | null | undefined,
  facts: { fitsSeries: boolean; edge: boolean },
): CardBillOutcome {
  return bill ? cardBillOutcome(bill, facts) : NONE
}

/** The card a payment's outcome names, when it names one. */
export function cardOf(
  view: Pick<ReviewView, 'rec'>,
  accountId: number,
): CardBillCard | undefined {
  return view.rec.cardBill?.cards.find((c) => c.accountId === accountId)
}

/** The statement the block offers for a card. */
export type StatementShown =
  | { kind: 'to-pay'; yearMonth: string; totalCents: number }
  | { kind: 'paid'; yearMonth: string; totalCents: number; paidOn: string }
  | { kind: 'nothing' }

/**
 * The statement a card's block talks about: the one to pay, unless the amount is close to one marked paid in the last
 * few days and not to the one to pay, which is the person having marked it from the dashboard before the bank's push.
 * Only chooses what is shown: whether the payment is asked about at all is `cardBillOutcome`'s.
 */
export function statementShown(
  card: Pick<CardBillCard, 'toPay' | 'paid'>,
  amountCents: number,
): StatementShown {
  const { toPay, paid } = card
  const nearPaid = paid !== null && nearTotal(amountCents, paid.totalCents)
  if (toPay && !(nearPaid && !nearTotal(amountCents, toPay.totalCents))) return { kind: 'to-pay', ...toPay }
  if (paid) return { kind: 'paid', ...paid }
  return { kind: 'nothing' }
}

/** A payment the rules may take as money out: an expense, or no type yet. Never money in. */
const moneyOut = (view: ReviewView) => view.type === null || view.type === 'expense'

/**
 * The other waiting payments that may be the same bill: money out in euros, the same amount, within three days either
 * side, and the other half of a same-bill pair whatever its day. The block lists each with a tick, ticked.
 */
export function sameBillRows(
  view: ReviewView,
  views: readonly ReviewView[],
  pair: PairSide | undefined,
): ReviewView[] {
  const euros = (v: ReviewView) => v.rec.currency === null || v.rec.currency === 'EUR'
  const found = views.filter(
    (v) =>
      v.rec.id !== view.rec.id &&
      moneyOut(v) &&
      euros(v) &&
      v.amountCents !== null &&
      v.amountCents === view.amountCents &&
      (v.rec.id === pair?.other.rec.id || Math.abs(dayGap(v.date, view.date)) <= SAME_BILL_DAYS),
  )
  return found.slice(0, MAX_CARD_BILL_WITH)
}

/** Whether the person may call a payment a card's bill: they have a deferred card and it is money out in euros. */
export function mayBeCardBill(view: ReviewView): boolean {
  return (
    view.rec.cardBill != null &&
    moneyOut(view) &&
    (view.rec.currency === null || view.rec.currency === 'EUR') &&
    (view.amountCents ?? 0) > 0
  )
}

/** The payment whose day the statement is marked paid on: the charge for a pair, else the payment itself. */
export function paidOnView(
  view: ReviewView,
  pair: PairSide | undefined,
): ReviewView {
  return pair?.role === 'announcement' ? pair.other : view
}

/** The day the statement is marked paid on: the charge's day for a pair, else the payment's own. */
export function paidOnOf(
  view: ReviewView,
  pair: PairSide | undefined,
): string {
  return paidOnView(view, pair).date
}

/**
 * A notice and its charge are one bill, marked paid on the charge's day, so the notice's outcome is judged on that
 * day's budget-month edge and not its own: a charge near midnight on a rollover day is never marked in one tap.
 */
export function judgedOnPaidDay(
  views: readonly ReviewView[],
  pairs: ReadonlyMap<string, PairSide>,
): ReviewView[] {
  return views.map((view) => {
    const pair = pairs.get(view.rec.id)
    if (pair?.role !== 'announcement') return view
    const edge = pair.other.edgeDays.length > 0
    const cardBill = cardBillOutcomeOf(view.rec.cardBill, { fitsSeries: view.hint !== null, edge })
    return { ...view, cardBill, oneTap: view.oneTap && cardBill.kind === 'none' }
  })
}

/** "Iberia Icon December marked paid · 2 Dec", with where the undo lives once the toast has gone. */
export function markedToast(
  cardName: string,
  yearMonth: string,
  paidOn: string,
): string {
  return `${cardName} ${monthName(yearMonth)} marked paid · ${shortDayLabel(paidOn)}\nNot added as an expense. To undo later, mark the statement as due.`
}

/** The spoken label of a Mark paid button: "Mark Iberia Icon December paid, 2.205,13 €", saying which statement first. */
export function markPaidLabel(
  cardName: string,
  yearMonth: string,
  amountCents: number,
  format: MoneyFormat,
): string {
  return `Mark ${cardName} ${monthName(yearMonth)} paid, ${formatCents(amountCents, format)}`
}

/**
 * What one tap on Mark paid sends for a payment ready for it, and what the toast says. Null when it is not ready, or
 * when a payment other than its pair may be the same bill: one tap takes nothing the person was not shown, so that one
 * goes through the review view, which lists it with a tick.
 */
export function readyMarking(
  view: ReviewView,
  views: readonly ReviewView[],
  pair: PairSide | undefined,
): { card: CardBillCard; marking: CardBillMarking; message: string } | null {
  if (view.cardBill.kind !== 'ready') return null
  const card = cardOf(view, view.cardBill.accountId)
  if (!card?.toPay) return null
  const same = sameBillRows(view, views, pair)
  if (same.some((v) => v.rec.id !== pair?.other.rec.id)) return null
  const paidOn = paidOnOf(view, pair)
  return {
    card,
    marking: {
      accountId: card.accountId,
      statement: { yearMonth: card.toPay.yearMonth, paidOn },
      with: same.map((v) => v.rec.id),
    },
    message: markedToast(card.name, card.toPay.yearMonth, paidOn),
  }
}

/** The payment as the list will read it once the person said it is not a card bill here: not looked at any more. */
export function notCardBillAnswered(
  rec: RecommendationInfo,
  answered: ReadonlySet<string>,
): RecommendationInfo {
  return rec.cardBill && answered.has(rec.id) ? { ...rec, cardBill: { ...rec.cardBill, looked: false } } : rec
}
