import { fullMonthLabel } from '../engine/dates'
import { MAX_ROWS_PER_REQUEST } from './ledgerParts'

/**
 * A budget month holds at most {@link MAX_ROWS_PER_REQUEST} rows, cancelled and pinned ones included, because the app
 * reads a month as rows in one request and refuses to open a ledger with a month it cannot read whole. A write that
 * would take a month past that is refused; one that adds nothing to a month never is, so a month already over it can
 * still be emptied.
 */
const most = (): string => MAX_ROWS_PER_REQUEST.toLocaleString('en-US')

/** The refusal of a write of one row. `month` is `YYYY-MM`. */
export function monthFullMessage(month: string): string {
  return `${fullMonthLabel(month)} already has ${most()} transactions, the most one month can hold`
}

/** The refusal of a write of many rows: an import or a bulk edit. */
export function monthOverflowMessage(month: string): string {
  return `This would put more than ${most()} transactions in ${fullMonthLabel(month)}, the most one month can hold`
}

/**
 * The first month, in calendar order, that `incoming` more rows would take past the bound. A month that gains nothing
 * is never named, however many rows it has.
 */
export function firstMonthOverBound(
  rowsIn: (month: string) => number,
  incoming: ReadonlyMap<string, number>,
): string | null {
  const over = [...incoming]
    .filter(([month, added]) => added > 0 && rowsIn(month) + added > MAX_ROWS_PER_REQUEST)
    .map(([month]) => month)
    .sort()
  return over[0] ?? null
}

/** Rows each month gains, from the budget month of each new or moved row. */
export function rowsPerMonth(months: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const month of months) counts.set(month, (counts.get(month) ?? 0) + 1)
  return counts
}
