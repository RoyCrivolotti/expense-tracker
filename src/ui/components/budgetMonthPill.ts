import type { Transaction } from '#src/types.ts'

/**
 * Whether a row in a list shows its budget month. `listMonth` is the month the screen shows: the Transactions list on
 * one budget month, the Dashboard's month for its Recent activity, the Transactions tab's month for a flag's rows in
 * the Flagged sheet. It is undefined only for a list on a screen with no month of its own (the Transactions list over
 * the last 3 months, all dates or a custom range), which shows the month on every row so a row without one never has
 * to be read as "this month".
 *
 * Decided from the screen, never from the rows: a paged or windowed list holds only some of its rows, and an answer
 * that changed as more arrived would make the tags come and go while scrolling.
 *
 * A row shows its month only when it is budgeted in another one: in Recent activity or a flag's rows in the days after
 * the month turns, or in a list still showing the previous filter's rows for a moment. The date's own month does not
 * count: with a budget month that starts before the 1st, the rows from the last days of the calendar month before are
 * the start of the one on screen, and a tag on each of them would say nothing.
 */
export function showsBudgetMonth(
  txn: Pick<Transaction, 'budgetMonth'>,
  listMonth: string | undefined,
): boolean {
  if (listMonth === undefined) return true
  return txn.budgetMonth !== listMonth
}
