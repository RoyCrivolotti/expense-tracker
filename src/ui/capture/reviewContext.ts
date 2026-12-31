import { createContext, useContext } from 'react'
import type { AccountStatement, Transaction } from '#src/types.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import type { PossibleDuplicateError, RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { TransactionSeed } from '../actions'
import type { ExpenseModel } from '../expenseModel'

/** What is different about a held answer to a question about a payment. */
export interface AnswerHeld {
  /** The payment stays in the list: the answer only says something about it. */
  stays: boolean
  /** What the message says when the send fails. */
  failed: (error: unknown) => string
}

/** What else a decision changes and is about. */
export interface DecisionExtras {
  /** Called whenever the payment comes back, by Undo or a failed send, to take back anything else it changed. */
  putBack?: (() => void) | undefined
  /** Other payments the decision settles with it, hidden and put back with it. */
  also?: readonly string[] | undefined
  /**
   * What the decision is about besides the payments it hides, such as the other half of its pair. Undoing a decision
   * also undoes a later one that shares anything with it.
   */
  touches?: readonly string[] | undefined
  /** Two decisions with the same key are never sent side by side (`PendingAction.inTurn`). */
  inTurn?: string | undefined
  /** The key of earlier decisions this one waits for too (`PendingAction.after`). */
  after?: string | undefined
  /** What the message says when no answer came, so that the payment may have been added. Only an add has it. */
  inDoubt?: string | undefined
  /** Set for an answer to a question about the payment, which may leave it in the list. */
  answer?: AnswerHeld | undefined
}

/**
 * Hides the payment, holds `send` for the undo window and shows `message`. A send that fails puts the payment back with
 * the reason and says `Couldn't ${failure}`. Two decisions are held at once, and a third sends the oldest. A payment
 * already held is not decided again.
 */
export type Decide = (
  id: string,
  message: string,
  failure: string,
  send: () => Promise<unknown>,
  extras?: DecisionExtras,
) => void

/**
 * What the app keeps of the payments waiting for a look: the list, its count and the undo window. The code that turns a
 * payment into the fields a person sees is not here, so it can load with the card and not with the app.
 */
export interface ReviewCore {
  model: ExpenseModel
  /** The payments not yet decided here, newest day first. One waiting out its undo is not among them. */
  items: RecommendationInfo[]
  /** How many reads of the list have landed, so the rows can be told apart from ones that were patched by hand. */
  loads: number
  /** A read of the list is on its way, so the rows may be about to change. */
  reading?: boolean
  /**
   * How many are open and count, those not loaded yet included: the number on the card, the Dashboard tab and the app
   * icon. A payment announced for a day still to come is listed but not counted (`countsToday`).
   */
  count: number
  /** This device's calendar day, which moves on at midnight: what counts and what waits for its day are judged on it. */
  today: string
  /** How many are open, counted or not, those not loaded yet included: how long the whole list is. */
  listed: number
  hasMore: boolean
  more: () => void
  error: string | null
  retry: () => void
  /** Why a payment came back after a failed send, by id. */
  failures: ReadonlyMap<string, string>
  /** False where the app cannot write (offline copy, read-only source): the rows are shown with no buttons. */
  canWrite: boolean
  decide: Decide
  /** Tells the screens a card's statement is now paid, once the send that marked it has landed. */
  statementMarked: (statement: AccountStatement) => void
  /** Creates the transaction for a payment through its recommendation. Absent where the app cannot write. */
  submit?:
    | ((
        id: string,
        input: NewTransaction,
      ) => Promise<Transaction>)
    | undefined
  /** Opens the add form. The form saves at once, so anything held is sent first. */
  openForm: (seed: TransactionSeed) => void
  /** Sends everything held now, oldest first. Resolves once the server has answered the last. */
  flush: () => Promise<void>
  /** The server refused to add a payment, for an entry it may already be: the question about the two is shown. */
  refused: (
    id: string,
    error: PossibleDuplicateError,
  ) => void
  /** The add form is open, on top of whatever opened it. */
  formOpen?: boolean
}

export const ReviewContext = createContext<ReviewCore | null>(null)

/** Null when no provider is mounted. */
export function useReviewCore(): ReviewCore | null {
  return useContext(ReviewContext)
}

/** The count the Dashboard tab shows. Zero without a provider. */
export function useReviewCount(): number {
  return useContext(ReviewContext)?.count ?? 0
}
