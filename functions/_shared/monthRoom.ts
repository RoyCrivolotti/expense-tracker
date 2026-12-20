/**
 * The bound on a budget month's rows (`src/domain/data/monthBound.ts`), as SQL that every write adding a row to a month
 * or moving one into it puts in its own statement or batch, so two requests cannot both pass it.
 *
 * The month's rows are read from `ledger_months` (migration 0039), which the triggers keep equal to
 * `SELECT COUNT(*) FROM transactions GROUP BY owner, budget_month`: every row, cancelled and pinned ones included,
 * which is what `monthRowsSql` counts against the same bound. That is one row read by key, where counting the month
 * would read every row in it.
 */
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthFullMessage, monthOverflowMessage } from '#src/domain/data/monthBound.ts'
import { guardSql } from './batchGuard'
import { HttpError } from './http'
import { idList } from './sqlIdList'
import type { Sql } from './transactionQuerySql'

const ROWS_IN_MONTH = 'COALESCE((SELECT n FROM ledger_months WHERE owner = ? AND budget_month = ?), 0)'

/** True when `month` can take one more row: the condition of a single insert or a single move. */
export function roomForOneSql(
  owner: string,
  month: string,
): Sql {
  return { sql: `${ROWS_IN_MONTH} + 1 <= ?`, params: [owner, month, MAX_ROWS_PER_REQUEST] }
}

/** For a batch that adds rows to several months: one guard a month, ahead of the inserts, that it can take them all. */
export function roomInMonthsGuard(
  db: D1Database,
  owner: string,
  incoming: ReadonlyMap<string, number>,
): D1PreparedStatement[] {
  const sql = guardSql(`${ROWS_IN_MONTH} + ? <= ?`)
  return [...incoming].map(([month, rows]) => db.prepare(sql).bind(owner, month, rows, MAX_ROWS_PER_REQUEST))
}

/**
 * Moving the rows `ids` of `owner` into `month` keeps it within the bound. Rows already in the month add nothing, so
 * an edit that moves none in holds whatever the month has. Read before the move. `prefix` counts the rows that move
 * once, for both uses of the count.
 *
 * The count starts from the id list and looks each id up by key: `CROSS JOIN` makes SQLite read the left side first.
 * Written as `owner = ? AND id IN (...)`, a database without planner statistics (as D1 may be) walks every row the
 * owner has instead. Not `INDEXED BY idx_txn_owner`, which would fail the statement if that index were ever dropped.
 */
function roomForMoveSql(
  owner: string,
  ids: readonly number[],
  month: string,
): { prefix: string; condition: string; params: Sql['params'] } {
  return {
    prefix: `WITH moving(k) AS (
        SELECT COUNT(DISTINCT t.id) FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value
        WHERE t.owner = ? AND t.budget_month <> ?) `,
    condition: `(SELECT k FROM moving) = 0 OR ${ROWS_IN_MONTH} + (SELECT k FROM moving) <= ?`,
    params: [idList(ids), owner, month, owner, month, MAX_ROWS_PER_REQUEST],
  }
}

export const monthFull = (month: string): HttpError => new HttpError(409, monthFullMessage(month))

export const monthOverflow = (month: string): HttpError => new HttpError(409, monthOverflowMessage(month))

/**
 * Refuses a bulk edit that would move rows into a full month before anything is written, and returns the guard that
 * makes the check hold again inside the batch: it goes ahead of the UPDATE. Empty when the patch sets no month.
 */
export async function moveIntoMonthGuard(
  db: D1Database,
  owner: string,
  ids: readonly number[],
  month: string | undefined,
): Promise<D1PreparedStatement[]> {
  if (month == null) return []
  const { prefix, condition, params } = roomForMoveSql(owner, ids, month)
  const check = await db
    .prepare(`${prefix}SELECT ${condition} AS ok`)
    .bind(...params)
    .first<{ ok: number }>()
  if (!check?.ok) throw monthOverflow(month)
  return [db.prepare(guardSql(condition, prefix)).bind(...params)]
}
