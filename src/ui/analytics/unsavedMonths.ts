/**
 * Offline, a window's copy has the rows of some months and only the totals of the rest (`model.savedMonths`). A card
 * that reads rows would show a month without them as if it had none, so it says so instead. A card that only adds
 * totals is right for every month and says nothing. Online, and for a model built from a whole dataset, every month a
 * card reads has its rows, and nothing here ever answers.
 */
import { type AnalyticsPeriod, type CompareMode, priorBudgetMonth, shiftBudgetMonth } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'

/** Why a card cannot be shown: the month on screen has no saved rows, or an earlier month the card reads has none. */
export type Unsaved = 'month' | 'earlier' | null

/** The words, approved as they are: the Transactions list's own line is the model. */
export const UNSAVED_WORDS = {
  month: "This month isn't available offline. Reconnect to see it.",
  earlier: "This compares with months that aren't available offline. Reconnect to see it.",
  groups: "These groups aren't available offline for this month. Reconnect to see them.",
  items: "Item counts aren't available offline for this month.",
  changes: "The changes compare with months that aren't available offline. Reconnect to see them.",
  rows: "These transactions aren't available offline. Reconnect to see them.",
} as const

/** What the export of a month says, offline, when the month's rows are not on this device. */
export const unsavedExportLine = (monthLabel: string): string =>
  `${monthLabel} isn't available offline. Reconnect to export it.`

/** The line for a card that cannot be shown. */
export const unsavedLine = (unsaved: 'month' | 'earlier'): string => UNSAVED_WORDS[unsaved]

/** True when `month` has rows that are not on this device. A month with no rows at all has nothing to miss. */
export function monthUnsaved(
  model: ExpenseModel,
  month: string,
): boolean {
  const saved = model.savedMonths
  return saved !== undefined && model.months.includes(month) && !saved.has(month)
}

/** Whether a card that reads the rows of `month` and of the `earlier` months, all months with data, can be shown. */
export function unsavedFor(
  model: ExpenseModel,
  month: string,
  earlier: readonly string[],
): Unsaved {
  if (monthUnsaved(model, month)) return 'month'
  return earlier.some((m) => monthUnsaved(model, m)) ? 'earlier' : null
}

/** The months with data before `month` that a 3-month average reads, as `computeMovers` and the spending groups take them. */
export const averageMonths = (
  months: readonly string[],
  month: string,
): string[] => months.filter((m) => m < month).slice(-3)

/** The months with data up to `month` that a 12-month trend shows, as the spending groups and their detail take them. */
export const trendMonths = (
  months: readonly string[],
  month: string,
): string[] => months.filter((m) => m <= month).slice(-12)

/** The month before, when it has data, as `computeSpendingPace` is given it. */
export function paceMonths(
  months: readonly string[],
  month: string,
): string[] {
  const prior = priorBudgetMonth(month)
  return months.includes(prior) ? [prior] : []
}

/**
 * The months the KPI tiles compare an open month with, cut to the same days, as `computeOverviewKpis` takes them: the
 * month before with data, the three before or the month a year back for a month, and the month a year back for the
 * year to date and the last 12 months, whose other months are whole and need only their totals.
 */
export function comparedMonths(
  months: readonly string[],
  month: string,
  period: AnalyticsPeriod,
  compare: CompareMode,
): string[] {
  const yearAgo = shiftBudgetMonth(month, -12)
  if (period !== 'month' || compare === 'prevYear') return months.includes(yearAgo) ? [yearAgo] : []
  return months.filter((m) => m < month).slice(compare === 'avg3' ? -3 : -1)
}
