import type { SameAnswer } from '../capture/sameAnswers'
import type { Money } from '../capture/sameMoney'

/** What "Same payment?" compares: waiting payments, the entries near them, and the person's answers so far. */
export interface SameMoney {
  items: Money[]
  answers: SameAnswer[]
  /** Whether a payment asked for is a card's bill, which takes no answer and is left out of `items`. */
  cardBill?: boolean
}

/** A waiting payment or an entry as it was read, so a write happens only while it is still so. */
interface AsRead {
  /** As stored. */
  amountCents: number | null
  text: string | null
}

/** One answer, about a waiting payment and another item. */
export interface AnsweredSame {
  payment: AsRead & { id: string }
  other: { payment: AsRead & { id: string } } | { entry: AsRead & { id: number; answeredBy: string | null } }
  same: boolean
  /** On a yes between two waiting payments, the merchant the one that stays takes from the one that goes. */
  name: string | null
  at: string
}

/** The row a payment is about to be saved as. */
export interface SavedRow {
  date: string
  type: string
  /** As stored: below zero for an investment taken back out. */
  amountCents: number
}

/** The person's answers to "Same payment?". */
export interface CaptureSameStore {
  /** These open payments and every entry that may be one of them, as the list compares them. */
  moneyNear(
    owner: string,
    ids: readonly string[],
  ): Promise<SameMoney>
  /** An open payment as the row it is about to be saved as, and every entry that may already be it. */
  moneyAsSaved(
    owner: string,
    id: string,
    row: SavedRow,
  ): Promise<SameMoney>
  /**
   * Remembers the answer, in one batch with what a yes changes: the payment goes, and its notices join the payment that
   * stays, or the one behind the entry. An entry typed by hand is answered by the payment from then on. False, with
   * nothing written, unless both items are still as they were read.
   */
  answerSame(
    owner: string,
    answered: AnsweredSame,
  ): Promise<boolean>
  /** How many times the person answered yes, and how many no. */
  countSameAnswers(owner: string): Promise<{ yes: number; no: number }>
}
