/*
 * What "Same payment?" reads on every list read. Every statement starts from the owner; a
 * page's ids and amounts are one JSON value each, as in `captureSuggestionsSql.ts`.
 */

/** How every push behind each payment is worded, the push that made it first. */
export const SAME_WORDINGS_SQL = `SELECT j.value AS rec_id, e.template_id, e.shape_id, e.amount_minus
FROM json_each(?2) j
CROSS JOIN capture_events e
WHERE e.owner = ?1 AND e.rec_id = j.value
ORDER BY e.grouped, e.received_at, e.id`

/** Entries of these prices and days that no payment answers for: typed by hand. */
export const SAME_TYPED_SQL = `SELECT t.id, t.date, t.description, t.type, t.amount_cents, t.account_id
FROM transactions t
WHERE t.owner = ?1 AND t.date >= ?2 AND t.date <= ?3 AND t.cancelled = 0
AND ABS(t.amount_cents) IN (SELECT value FROM json_each(?4))
AND NOT EXISTS (SELECT 1 FROM recommendations r WHERE r.owner = ?1 AND r.txn_id = t.id)
ORDER BY t.date DESC, t.id DESC
LIMIT 2000`

/**
 * Entries of these prices that came from a notice of these days, whatever day the person gave them: one row per push
 * behind each, the push that made it first.
 */
export const SAME_ADDED_SQL = `SELECT t.id, t.date, t.description, t.type, t.amount_cents, t.account_id,
r.id AS rec_id, r.occurred_at, r.local_date, r.created_at, e.template_id, e.shape_id, e.amount_minus
FROM recommendations r
CROSS JOIN transactions t ON t.id = r.txn_id
LEFT JOIN capture_events e ON e.owner = ?1 AND e.rec_id = r.id
WHERE r.owner = ?1 AND r.state = 'submitted' AND r.local_date >= ?2 AND r.local_date <= ?3
AND t.owner = ?1 AND t.cancelled = 0 AND ABS(t.amount_cents) IN (SELECT value FROM json_each(?4))
ORDER BY r.local_date DESC, r.id DESC, e.grouped, e.received_at, e.id
LIMIT 2000`

/** Every answer the person gave: a handful a month. */
export const SAME_ANSWERS_SQL = 'SELECT item_a, item_b, same FROM capture_same_answers WHERE owner = ?1'
