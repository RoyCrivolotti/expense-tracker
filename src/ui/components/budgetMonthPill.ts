import type { Transaction } from '#src/types.ts'

/**
 * Whether a row in a list shows its budget month. `listMonth` is the one budget month the list is filtered to, or
 * undefined for a list that can hold several (a range of dates, Recent activity, a flag's rows). Such a list shows the
 * month on every row, so a row without one never has to be read as "this month".
 *
 * Decided from the filter, never from the rows: a paged or windowed list holds only some of its rows, and an answer
 * that changed as more arrived would make the pills come and go while scrolling.
 *
 * In a list of one month, a row shows it when the month differs from the one it is dated in (a payment on 30 September
 * counted in October, the case the pill exists for) or from the list's own, which a list still showing the previous
 * filter's rows can hold for a moment.
 */
export function showsBudgetMonth(
  txn: Pick<Transaction, 'date' | 'budgetMonth'>,
  listMonth: string | undefined,
): boolean {
  if (listMonth === undefined) return true
  return txn.budgetMonth !== listMonth || txn.budgetMonth !== txn.date.slice(0, 7)
}

/**
 * `listMonth` for a short list held whole, such as Recent activity: the month on screen when every row is budgeted in
 * it, and undefined, so every row shows its month, when any row is not. Only for a list whose rows are all in hand; a
 * list read in pages takes its month from its filter.
 */
export function heldListMonth(
  txns: readonly Pick<Transaction, 'budgetMonth'>[],
  month: string,
): string | undefined {
  return txns.every((txn) => txn.budgetMonth === month) ? month : undefined
}
