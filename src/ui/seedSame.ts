import type { PossibleDuplicateError } from '../data/recommendationsApi'
import type { TransactionSeed } from './actions'

/** "Same payment?" as the review view asks it. */
export interface SeedSameAsk {
  /** "Keeps the charge of 2 Dec". */
  keeps: string
  /** The other item: its name, its amount, and its day with what it is. */
  other: { name: string; amount: string; detail: string }
  /** The two items, for the buttons as a screen reader says them. */
  items: string
  /** The server has just refused to add the payment until this is answered. */
  refused: boolean
}

/** What an answer does to the form: it moves on, or stays with the name the payment has taken, if any. */
export type SeedSameAnswered =
  | { leaves: true; following: TransactionSeed | undefined }
  | { leaves: false; named: { description: string; categoryId: number | null } | null }

/** The question about a captured payment, read from the list as it stands. */
export interface SeedSame {
  watch: (listener: () => void) => () => void
  /** Names the question there is now, and changes with it. Empty without one. */
  key: () => string
  ask: () => SeedSameAsk | null
  answer: (same: boolean) => SeedSameAnswered
  /** The server refused to add the payment, for this entry. The question then shows. */
  refused: (error: PossibleDuplicateError) => void
  /** Shows the question where it is on screen. Set by the block that asks it. */
  show?: (() => void) | undefined
  /** Sends what is held. Settles once the answer about this payment, if one was held, has been taken or refused. */
  sent: () => Promise<void>
}
