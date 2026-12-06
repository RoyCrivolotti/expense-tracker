import { shiftBudgetMonth, type TxnFilter } from '#src/engine/index.ts'
import type { ListView } from '../transactionListView'
import styles from './tabs.module.css'

/** The words, approved as they are. */
export const OFFLINE_LIST_WORDS = {
  month: "This month's transactions aren't available offline. Reconnect to see them.",
  range: "Some of these months aren't available offline. Reconnect to see all their transactions.",
} as const

/**
 * The budget months with data whose rows a filter can list. A range of dates reaches the month each end falls in and,
 * since a row dated late in a month can be booked to the next one, the month after the last; no dates at all reach
 * every month.
 */
export function monthsReached(
  filter: TxnFilter,
  months: readonly string[],
): string[] {
  if (filter.dateFrom || filter.dateTo) {
    const from = filter.dateFrom?.slice(0, 7) ?? ''
    const to = filter.dateTo ? shiftBudgetMonth(filter.dateTo.slice(0, 7), 1) : '9999-12'
    return months.filter((m) => m >= from && m <= to)
  }
  return filter.month !== undefined ? months.filter((m) => m === filter.month) : [...months]
}

/**
 * What the Transactions list says when the browser is offline and holds only some months' rows. A month that is not
 * saved here has totals and, at most, the rows kept in every month (investments, instalments, flagged and settled
 * rows), so the list says so above whatever it shows, and its count and net spend, which would read as the month's,
 * are not given. A range that reaches such a month says so the same way. Under the list, how many months it is
 * showing, since the totals of every month are known and the rows of most are not.
 */
export function offlineWindowNotes(
  saved: ReadonlySet<string>,
  months: readonly string[],
  filter: TxnFilter,
  shown: number,
): Pick<ListView, 'failed' | 'footer' | 'notice'> & Partial<Pick<ListView, 'count' | 'totalCents'>> {
  const reached = monthsReached(filter, months)
  const missing = reached.some((m) => !saved.has(m))
  const single = !filter.dateFrom && !filter.dateTo && filter.month !== undefined
  const line = <p className={styles.windowNote}>{single ? OFFLINE_LIST_WORDS.month : OFFLINE_LIST_WORDS.range}</p>
  const count = saved.size
  return {
    ...(missing ? { failed: line, count: null, totalCents: null, ...(shown > 0 ? { notice: line } : {}) } : {}),
    footer: (
      <p className={styles.windowNote}>
        Showing the {count} month{count === 1 ? '' : 's'} available offline.
      </p>
    ),
  }
}
