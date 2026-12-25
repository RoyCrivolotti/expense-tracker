/**
 * Whether a month's statement asks for a payment. One whose refunds are larger than its spending (a negative total)
 * does not: the card owes that money back. Such a month is a credit: never due, never offered as a bill to pay or by
 * the one-tap button. Its sheet still lets it be settled, which marks it exactly as paying a statement does, so cash
 * counts it as it always has.
 */
export const statementOwes = (amountCents: number): boolean => amountCents > 0
