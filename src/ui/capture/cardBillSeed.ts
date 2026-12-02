import type { CardBillMarking } from '#src/data/recommendationDecisionsApi.ts'
import { cleanText } from '#src/domain/capture/text.ts'
import { formatCents, type MoneyFormat } from '#src/engine/money.ts'
import type { SeedCardBill } from '../actions'
import { shortDayLabel } from '../format'
import {
  markedToast,
  mayBeCardBill,
  paidOnView,
  sameBillRows,
  statementShown,
  type StatementShown,
} from './reviewCardBill'
import { monthName } from './cardBillText'
import type { ReviewView } from './reviewFields'
import { monthEdgeNotice } from './reviewNotice'
import type { PairSide } from './reviewWhy'

/** What the review view needs to ask about a card's bill, and to act on the answer. */
interface CardBillSteps {
  /** The payments waiting, for the others that may be the same bill. */
  views: readonly ReviewView[]
  pair: PairSide | undefined
  format: MoneyFormat
  /** Holds the decision for the undo window. */
  mark: (
    view: ReviewView,
    marking: CardBillMarking,
    message: string,
  ) => void
  notCardBill: (view: ReviewView) => Promise<void>
}

/** What the toast says once the payments go with no statement written: one already marked paid, or nothing to pay. */
export function removedToast(
  cardName: string,
  statement: StatementShown,
): string {
  const said =
    statement.kind === 'paid'
      ? `${cardName} ${monthName(statement.yearMonth)} was already marked paid.`
      : `Nothing was marked paid.`
  return `Removed as ${cardName} bill\nNot added as an expense. ${said}`
}

/** The block's seed before the queue adds what moving on means: `mark` only holds the decision. */
export type CardBillDraft = Omit<SeedCardBill, 'mark'> & {
  mark: (...args: Parameters<SeedCardBill['mark']>) => void
}

/**
 * The review view's card-bill block for a payment, or nothing for one the person cannot call a card bill. Asked about
 * (`ask`, `ready`) it opens on the one card; with two cards (`which`) it offers those; otherwise it waits behind "This
 * is a card bill" with every card.
 */
export function cardBillSeed(
  view: ReviewView,
  steps: CardBillSteps,
): CardBillDraft | undefined {
  const bill = view.rec.cardBill
  if (!bill || !mayBeCardBill(view)) return undefined
  const amountCents = view.amountCents ?? 0
  const outcome = view.cardBill
  const offered =
    outcome.kind === 'which'
      ? bill.cards.filter((c) => outcome.accountIds.includes(c.accountId))
      : outcome.kind === 'none'
        ? bill.cards
        : bill.cards.filter((c) => c.accountId === outcome.accountId)
  // A notice's statement is paid on its charge's day: the edge, and the day to move to, are the charge's.
  const day = paidOnView(view, steps.pair)
  const paidOn = day.date
  const notice = monthEdgeNotice(day)
  return {
    asked: outcome.kind !== 'none',
    cards: offered.map((c) => ({ accountId: c.accountId, name: c.name, statement: statementShown(c, amountCents) })),
    amountCents,
    paidOn,
    ...(notice ? { notice } : {}),
    others: sameBillRows(view, steps.views, steps.pair).map((v) => ({
      id: v.rec.id,
      label: `Also remove the other ${formatCents(amountCents, steps.format)} waiting (${shortDayLabel(v.date)})`,
    })),
    merchant: view.rec.named === false || view.rec.merchantRaw === null ? null : cleanText(view.rec.merchantRaw),
    mark: (
      card,
      paid,
      others,
    ) => {
      const { statement } = card
      const marking: CardBillMarking = {
        accountId: card.accountId,
        statement: statement.kind === 'to-pay' ? { yearMonth: statement.yearMonth, paidOn: paid } : null,
        with: [...others],
      }
      const message =
        statement.kind === 'to-pay'
          ? markedToast(card.name, statement.yearMonth, paid)
          : removedToast(card.name, statement)
      steps.mark(view, marking, message)
    },
    notCardBill: () => steps.notCardBill(view),
  }
}
