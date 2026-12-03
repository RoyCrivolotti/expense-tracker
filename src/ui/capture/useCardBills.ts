import { useState } from 'react'
import { markCardBill, markNotCardBill, type CardBillMarking } from '#src/data/recommendationDecisionsApi.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import type { Decide, ReviewCore } from './reviewContext'
import { markPaidLabel, readyMarking } from './reviewCardBill'
import type { ReviewView } from './reviewFields'
import { rowTitle } from './reviewRowText'
import type { PairSide } from './reviewWhy'

/** What the review does with a card's bill: held as any decision is, or the "no" sent at once. */
export interface CardBills {
  /** Payments answered "Not a card bill" here, until the next read brings the server's own answer. */
  notBills: ReadonlySet<string>
  /** Holds the marking for the undo window, taking the other payments it names with it. */
  mark: (
    view: ReviewView,
    marking: CardBillMarking,
    message: string,
  ) => void
  /** Sends "Not a card bill" now; the list stops asking about the payment at once. */
  notCardBill: (view: ReviewView) => Promise<void>
}

/** The payments answered "Not a card bill", and the answer. */
export function useNotCardBills(loads: number): Pick<CardBills, 'notBills' | 'notCardBill'> {
  const [notBills, setNotBills] = useState<ReadonlySet<string>>(new Set())
  const [seenLoads, setSeenLoads] = useState(loads)
  if (seenLoads !== loads) {
    setSeenLoads(loads)
    setNotBills(new Set())
  }
  return {
    notBills,
    notCardBill: async (view) => {
      await markNotCardBill(view.rec.id)
      setNotBills((held) => new Set(held).add(view.rec.id))
    },
  }
}

/** Holds the marking of a card's bill as any decision is. */
export const billMarker =
  (
    decide: Decide,
    statementMarked: ReviewCore['statementMarked'],
  ): CardBills['mark'] =>
  (
    view,
    marking,
    message,
  ) => {
    const { statement, accountId } = marking
    // Only once the server has it: Undo sends nothing and a failed send marks nothing, so neither is told.
    const send = async () => {
      await markCardBill(view.rec.id, marking)
      if (statement)
        statementMarked({ accountId, yearMonth: statement.yearMonth, paid: true, paidOn: statement.paidOn })
    }
    // The day it was paid is overwritten by a later marking of the same statement, so two of those go in turn.
    const paid = statement ? `statement:${accountId}:${statement.yearMonth}` : undefined
    decide(view.rec.id, message, `remove ${rowTitle(view).long} as a card bill`, send, {
      also: marking.with,
      touches: paid ? [paid] : [],
      inTurn: paid,
    })
  }

/** Mark paid on a row or a tie: what its button says to a screen reader, and the one tap. */
export function oneTapBills(
  bills: CardBills,
  views: readonly ReviewView[],
  pairs: ReadonlyMap<string, PairSide>,
  format: MoneyFormat,
) {
  const ready = (view: ReviewView) => readyMarking(view, views, pairs.get(view.rec.id))
  return {
    markLabel: (view: ReviewView) => {
      const found = ready(view)
      const statement = found?.marking.statement
      return found && statement
        ? markPaidLabel(found.card.name, statement.yearMonth, view.amountCents ?? 0, format)
        : `Mark ${rowTitle(view).long} paid`
    },
    mayMark: (view: ReviewView) => ready(view) !== null,
    markPaid: (view: ReviewView) => {
      const found = ready(view)
      if (found) bills.mark(view, found.marking, found.message)
    },
  }
}
