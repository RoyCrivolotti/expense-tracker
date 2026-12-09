import { paymentDirection } from '#src/domain/capture/direction.ts'
import { wholeEuros, type WaitingTotals } from '#src/domain/capture/totals.ts'
import { formatCents, formatCentsCompact, type MoneyFormat } from '#src/engine/money.ts'
import type { TxnType } from '#src/types.ts'
import { shortDayLabel } from '../format'
import type { ReviewView } from './reviewFields'

const TYPE_WORD: Record<TxnType, string> = {
  expense: 'Expense',
  income: 'Income',
  investment: 'Investment',
  refund: 'Refund',
}

export const typeWord = (type: TxnType | null): string => (type ? TYPE_WORD[type] : 'Type: pick one')

const fromIso = (iso: string) => new Date(`${iso}T12:00:00`)

/** "Tue 1 Dec", from a `YYYY-MM-DD` date. */
export function weekdayDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(fromIso(iso))
}

/** "due 10 Nov", from a series' usual date. The date is one word: it never breaks across lines. */
export const dueOn = (usualDate: string) => `due ${shortDayLabel(usualDate).replace(' ', '\u00a0')}`

/** "Dec", from a `YYYY-MM` budget month. */
export function monthWord(yearMonth: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(fromIso(`${yearMonth}-01`))
}

const SIGN = { in: '+', out: '\u2212' } as const

/**
 * The amount with its sign, as the row and the toast show it: a plus for money in, a minus for money out, and no sign
 * where the direction is not known or the amount is zero. Not in euros, it is written in its own currency. An unknown
 * amount is blank.
 */
export function signedAmount(
  view: Pick<ReviewView, 'amountCents' | 'type' | 'reasons' | 'rec'>,
  format: MoneyFormat,
): string {
  if (view.amountCents === null) return ''
  const direction = view.amountCents === 0 ? null : paymentDirection(view.type)
  const amount = view.reasons.includes('foreign') ? foreignAmount(view) : formatCents(view.amountCents, format)
  return `${direction ? SIGN[direction] : ''}${amount}`
}

/** One of the header's totals. */
export interface TotalChip {
  way: 'in' | 'out'
  /** "+1.850 €": whole euros, since the cents are on the rows. */
  text: string
  /** What a screen reader adds after it. */
  spoken: string
}

/** The header's totals, money in first. A side whose total is zero in whole euros has no chip. */
export function totalChips(
  totals: WaitingTotals,
  format: MoneyFormat,
): TotalChip[] {
  const sides = [
    { way: 'in', cents: totals.inCents, spoken: 'coming in' },
    { way: 'out', cents: totals.outCents, spoken: 'going out' },
  ] as const
  return sides
    .filter((side) => wholeEuros(side.cents) !== 0)
    .map(({ way, cents, spoken }) => ({ way, text: `${SIGN[way]}${formatCentsCompact(cents, format)}`, spoken }))
}

/** The seven fields as one line: type, category, account, date, budget month. Amount and description sit on the first. */
export function detailLine(view: ReviewView): string {
  return [
    typeWord(view.type),
    view.categoryName ?? 'No category',
    view.accountName ?? 'No account',
    weekdayDay(view.date),
    `${monthWord(view.budgetMonth)} budget`,
  ].join(' · ')
}

/** The undo toast: what was done on the first line, all seven fields on the second. */
export function toastText(
  verb: string,
  view: ReviewView,
  format: MoneyFormat,
): string {
  return `${verb} · ${view.description || 'Unnamed payment'} ${signedAmount(view, format)}\n${detailLine(view)}`.replace(
    / \n/,
    '\n',
  )
}

/** An amount in a currency other than euros, written with its own code. Never read as euros. */
export function foreignAmount(view: Pick<ReviewView, 'amountCents' | 'rec'>): string {
  const major = (view.amountCents ?? 0) / 100
  const code = view.rec.currency ?? ''
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: code }).format(major)
  } catch {
    return `${major.toFixed(2)} ${code}`
  }
}

/** How many payments the card shows on a phone and on a wide screen. "See all" opens the rest. */
export const SHOWN_PHONE = 3
export const SHOWN_WIDE = 5

/** One more than the limit shows them all: a "See all" for a single hidden payment is wasted effort. */
export function rowsShown(
  total: number,
  limit: number,
): number {
  return total === limit + 1 ? total : limit
}

/**
 * How many wait, by the card's number: "2 to review". A payment announced for a day still to come is not counted, so a
 * card that lists only those has no number, as the tab has none: "To review", over its announced group.
 */
export function headerCount(
  count: number,
  listed: number,
): string {
  return count === 0 && listed > 0 ? 'To review' : `${count} to review`
}
