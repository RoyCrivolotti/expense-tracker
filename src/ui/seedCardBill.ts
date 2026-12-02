import type { SeedNotice, TransactionSeed } from './actions'
import type { StatementShown } from './capture/reviewCardBill'

/** A deferred card the review view offers as the one a bill is for, with the statement it would pay. */
export interface SeedBillCard {
  accountId: number
  name: string
  statement: StatementShown
}

/** What the review view's card-bill block shows and does. */
export interface SeedCardBill {
  /** The list asked about it, so the block is open from the start; otherwise it waits behind "This is a card bill". */
  asked: boolean
  /** The card asked about, alone; the cards that both fit; or for the person's own say-so, every deferred card. */
  cards: SeedBillCard[]
  amountCents: number
  /** The day the statement is marked paid on: the payment's, or the charge's for a bill said twice. */
  paidOn: string
  /** Set when that day may fall in another budget month: the edge note, with its button to move the day. */
  notice?: SeedNotice
  /** The other payments waiting that may be the same bill, each removed with it unless unticked. */
  others: { id: string; label: string }[]
  /** The merchant the bank named, to say what "Not a card bill" remembers, or null for a payment with none. */
  merchant: string | null
  /**
   * Holds the decision for the undo window: the statement marked paid on `paidOn`, the payment and `others` removed.
   * Hands back the payment to show next, as "Don't add" does.
   */
  mark: (
    card: SeedBillCard,
    paidOn: string,
    others: readonly string[],
  ) => TransactionSeed | undefined
  /** Sends "Not a card bill" now. Rejects with the reason when the server refused it. */
  notCardBill: () => Promise<void>
}
