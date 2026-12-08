/*
 * What a notification reads besides the open payments: which categories and accounts are still in use, and the monthly
 * series a waiting payment could fit. Every statement starts from the owner.
 */

export const ACTIVE_CATEGORIES_SQL = `SELECT id, name FROM categories WHERE owner = ?1 AND active = 1`

export const ACTIVE_ACCOUNTS_SQL = `SELECT id FROM accounts WHERE owner = ?1 AND active = 1`

/**
 * The most descriptions whose rows are read for one notification: a waiting payment fits a handful at most. One more
 * is asked for, so a read that would leave some out is known and refused (`readSeriesFor`).
 */
export const MAX_SERIES_DESCRIPTIONS = 200

/**
 * The descriptions of the rows of these prices dated in these days: ?2 and ?3 the first and last day, ?4 the prices.
 * A series fits a payment only when its newest charge has the payment's price (`matchPushesToSeries`), and it waits
 * for a charge only for a few months after that one, so every series a payment could fit has a row here. The rows are
 * reached through `idx_txn_owner_date`, so the cost is the owner's rows of those days, not of the ledger. The plus
 * on `description_norm` keeps the planner off that column's index, which would walk every row the owner has; an
 * `INDEXED BY` would fail the statement if the index were ever renamed.
 */
export const SERIES_CANDIDATES_SQL = `SELECT DISTINCT description_norm FROM transactions
WHERE owner = ?1 AND date >= ?2 AND date <= ?3 AND cancelled = 0 AND plan_id IS NULL AND +description_norm > ''
AND ABS(amount_cents) IN (SELECT value FROM json_each(?4))
LIMIT ${MAX_SERIES_DESCRIPTIONS + 1}`

/**
 * Every row of these descriptions (?2), in the order `foldSeries` reads them: what `SERIES_SQL` returns, for a few
 * descriptions instead of all. Each description is one search of `idx_txn_owner_desc_norm`.
 */
export const SERIES_OF_DESCRIPTIONS_SQL = `
SELECT description_norm, account_id, category_id, type, date, id, budget_month, description, amount_cents
FROM transactions
WHERE owner = ?1 AND cancelled = 0 AND plan_id IS NULL
AND description_norm IN (SELECT value FROM json_each(?2) WHERE value > '')
ORDER BY description_norm, date, id`
