import { formatCents, type MoneyFormat } from '#src/engine/money.ts'
import type { SeedBillCard } from '../actions'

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

/** "Iberia Icon, December": a card as a choice, with the month it would pay. */
export function choiceLabel(card: SeedBillCard): string {
  const { statement } = card
  return statement.kind === 'nothing' ? card.name : `${card.name}, ${monthName(statement.yearMonth)}`
}

/** A statement marked done is paid, or settled when it came to a credit: the card owed that money back. */
export const doneWord = (totalCents: number): string => (totalCents < 0 ? 'settled' : 'paid')

/** The primary button's words for what the chosen card's statement allows. */
export function primaryLabel(card: SeedBillCard): string {
  const { statement } = card
  if (statement.kind === 'to-pay') return `Mark ${monthName(statement.yearMonth)} paid`
  return statement.kind === 'paid' ? `Remove, already ${doneWord(statement.totalCents)}` : 'Remove as card bill'
}
