/** A waiting payment, and any others the person ticked with it, marked as a deferred card's bill. */
export interface CardBillMark {
  /** The payment and the others, every one still open, none twice. */
  ids: string[]
  /** The person's own deferred card. */
  accountId: number
  /** The statement to mark paid, or null when it was already paid or had nothing to pay. */
  statement: { yearMonth: string; paidOn: string } | null
  /** The merchant keys remembered as the card's bills: the payment's own, and its announcement's or charge's. */
  keys: string[]
  at: string
}

/**
 * A remembered answer to "is this a card bill?", as Settings lists it. A yes names its card, or null once the card was
 * deleted; a no names none.
 */
export interface RememberedCardBill {
  /** The merchant key the answer is for (`merchantKeyOf`): folded, less its store and terminal numbers. */
  key: string
  answer: 'yes' | 'no'
  card: { id: number; name: string; active: boolean } | null
  updatedAt: string
}

/** The most remembered answers Settings lists, newest first. One per sender, so a person reaches it only in years. */
export const MAX_CARD_BILLS_LISTED = 200

/** The person's answers to "is this a card bill?", and the account they name. */
export interface CaptureCardBillStore {
  /** How the person's account settles, or null when it is not theirs or not there. */
  accountSettlement(
    owner: string,
    accountId: number,
  ): Promise<'immediate' | 'deferred' | null>
  /**
   * Marks the statement paid, dismisses every payment with the outcome `card-bill` and its text blanked, and remembers
   * the keys, in one batch. Nothing is written unless every payment is still open and the card is still deferred, so
   * false means another decision got there first.
   */
  markCardBill(
    owner: string,
    mark: CardBillMark,
  ): Promise<boolean>
  /** Marks an open payment "not a card bill", with a no for its merchant key when it has one. False when it is not open. */
  markNotCardBill(
    owner: string,
    id: string,
    key: string | null,
    at: string,
  ): Promise<boolean>
}

/** The remembered answers as Settings shows them, and Forget. */
export interface CaptureCardBillAnswers {
  /** The person's remembered answers, newest first, at most `MAX_CARD_BILLS_LISTED`. */
  listCardBillAnswers(owner: string): Promise<RememberedCardBill[]>
  /** Forgets the person's answer for a merchant key. False when they had none. Nothing else changes. */
  forgetCardBillAnswer(
    owner: string,
    key: string,
  ): Promise<boolean>
}
