import { formatCents, type MoneyFormat } from '#src/engine/money.ts'

// The words the card-bill block shares with the rows. Kept apart from `reviewCardBill`: the block loads with the add
// form, and the rules would come with it.

/** "December", from a `YYYY-MM` month. */
export function monthName(yearMonth: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(new Date(`${yearMonth}-01T12:00:00`))
}

/** What the bank charged against what is logged on the statement, money first and then what it may mean. */
export function differenceLine(
  chargedCents: number,
  loggedCents: number,
  format: MoneyFormat,
): string {
  const gap = formatCents(Math.abs(chargedCents - loggedCents), format)
  if (chargedCents > loggedCents) return `The bank charged ${gap} more. Some purchases may not be logged.`
  if (chargedCents < loggedCents)
    return `The bank charged ${gap} less. A refund may be missing, or a purchase logged twice.`
  return 'Matches what you logged.'
}
