/*
 * What the list of recommendations reads to say whether each payment may be a deferred card's bill (`cardBillFor`), and
 * what the two card-bill routes write. Every statement starts from the owner; a page's ids and keys are one JSON value
 * each, as in `captureSuggestionsSql.ts`.
 */

/** The person's accounts: which are deferred cards, their names, and the current accounts' names. A handful of rows. */
export const CARD_BILL_ACCOUNTS_SQL = `SELECT id, name, settlement, active FROM accounts WHERE owner = ?1`

export const ROLLOVER_DAY_SQL = `SELECT budget_rollover_day FROM settings WHERE owner = ?1`

const ACTIVE_CARDS = `SELECT id FROM accounts WHERE owner = ?1 AND settlement = 'deferred' AND active = 1`

/**
 * What is logged on each active deferred card per budget month: expenses less refunds, cancelled rows left out. It is
 * the dashboard's figure (`computeCashReconciliation`, `cardCharges`) read from `ledger_cells`, which holds every row of
 * `transactions` once, pinned or not, so it equals that sum over the same rows (a test holds them to it). `pinned` is
 * listed so the read seeks the owner's cells by the key's second column instead of walking every owner's.
 */
export const STATEMENT_TOTALS_SQL = `SELECT c.account_id, c.budget_month AS year_month,
  SUM(CASE WHEN c.type = 'refund' THEN -c.sum_cents ELSE c.sum_cents END) AS total_cents
FROM ledger_cells c
WHERE c.owner = ?1 AND c.pinned IN (0, 1) AND c.cancelled = 0 AND c.type NOT IN ('income', 'investment')
AND c.account_id IN (${ACTIVE_CARDS})
GROUP BY c.account_id, c.budget_month`

/** The statements of the active deferred cards marked paid. A month with no row, or one marked due, is unpaid. */
export const PAID_STATEMENTS_SQL = `SELECT account_id, year_month, paid_on FROM account_statements
WHERE owner = ?1 AND paid = 1 AND account_id IN (${ACTIVE_CARDS})`

/** Whether the bank wrote a minus on each payment's amount, read from the push that made it (`SUGGESTION_EVENTS_SQL`). */
export const AMOUNT_MINUS_SQL = `SELECT j.value AS rec_id, e.amount_minus
FROM json_each(?2) j
CROSS JOIN capture_events e
WHERE e.owner = ?1
AND e.id = (SELECT id FROM capture_events WHERE owner = ?1 AND rec_id = j.value ORDER BY grouped, received_at, id LIMIT 1)`

/** The payments of a page the person said are not a card bill. */
export const NOT_CARD_BILL_SQL = `SELECT r.id AS rec_id FROM json_each(?2) j
CROSS JOIN recommendations r WHERE r.owner = ?1 AND r.id = j.value AND r.not_card_bill = 1`

/** The person's answers for the merchant keys of a page. */
export const CARD_BILL_ANSWERS_SQL = `SELECT key, account_id, answer FROM capture_card_bills
WHERE owner = ?1 AND key IN (SELECT value FROM json_each(?2))`
