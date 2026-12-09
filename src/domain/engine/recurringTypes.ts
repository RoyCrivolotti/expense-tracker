import type { TxnType } from '../types'

export type RecurringFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export interface RecurringSuggestion {
  /** Which series this is: its description, account, category and type, as `groupKeyString` writes them. */
  seriesKey: string
  /** The date of the series' newest logged charge. */
  lastChargeDate: string
  description: string
  type: TxnType
  accountId: number
  categoryId: number
  /** The amount of the newest charge in the series. */
  amountCents: number
  /** The date the charge is expected on. */
  predictedDate: string
  /**
   * Where the charge belongs by this series' own booking habit. Dismissals are keyed on it because it is stable
   * per series; the month "+" files a charge under is the add form's rule for its date, not this.
   */
  predictedBudgetMonth: string
  /** Days before `predictedDate` that the suggestion starts to show: a day's notice plus how early the series has recently landed. */
  leadDays: number
}

/**
 * How many of a series' newest charges are known by their amount: enough to tell a charge that is the same every
 * month from one that changes (`usualAmount`).
 */
export const SERIES_TAIL_AMOUNTS = 3

export interface GroupKey {
  normalizedDesc: string
  accountId: number
  categoryId: number
  type: TxnType
}

export interface OccurrenceGroup {
  key: GroupKey
  label: string
  categoryId: number
  amountCents: number
  /** The amounts of the newest charges, up to `SERIES_TAIL_AMOUNTS` of them, oldest first. The last is `amountCents`. */
  newestAmounts: number[]
  dates: string[]
  budgetMonths: Set<string>
  /** Per-occurrence months from the date's calendar month to its budget month. */
  budgetOffsets: number[]
}

/**
 * What the series usually costs, as cents without a sign: the amount at least two of its newest `SERIES_TAIL_AMOUNTS`
 * charges share. Null for a bill that changes every month, whose newest charges all differ. Two of three and not all
 * three, so that one charge at another amount (a price rise, or one payment saved under the series' name that was not
 * its charge) does not make a fixed price look like one that varies.
 */
export function usualAmount(group: Pick<OccurrenceGroup, 'newestAmounts'>): number | null {
  const amounts = group.newestAmounts.map(Math.abs)
  return amounts.find((cents, i) => amounts.indexOf(cents) !== i) ?? null
}
