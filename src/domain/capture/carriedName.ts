/** A payment's text, and whether that is a merchant (`merchantKeyOf`). */
export interface PaymentText {
  merchantRaw: string | null
  named: boolean
}

/**
 * The merchant a payment takes from another notice of it when the two become one, or null when it keeps its own text. A
 * balance notice names no merchant and its wording can never learn one, while the notice of the bill or the card hold
 * does. A name of its own is never replaced, and a whole message is never carried, since it is no name.
 */
export function carriedName(
  stays: PaymentText,
  goes: PaymentText,
): string | null {
  return stays.named || !goes.named ? null : goes.merchantRaw
}
