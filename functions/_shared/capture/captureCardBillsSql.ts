import { DESCRIPTION_IS_MESSAGE, EVENT_HAS_TEXT, EVENT_NUMBERS_SET, EVENT_TEXT_SET } from './captureEventsSql'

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

/**
 * The condition every card-bill write is guarded by, so the writes of one decision happen together or not at all: the
 * card `?2` is the person's own deferred card, and every recommendation in the JSON list `?3` is the person's and still
 * open (`?4` of them). Each statement of the batch repeats it, and the one that decides them comes last, so a decision
 * that raced this one leaves every statement with nothing to change.
 */
const ALL_OPEN = `EXISTS (SELECT 1 FROM accounts WHERE owner = ?1 AND id = ?2 AND settlement = 'deferred')
AND (SELECT COUNT(*) FROM json_each(?3) j CROSS JOIN recommendations r
  WHERE r.id = j.value AND r.owner = ?1 AND r.state = 'open') = ?4`

/** `setStatementPaid`'s upsert, guarded: the statement of card `?2` for `?5` marked paid on `?6`. */
export const MARK_STATEMENT_PAID_SQL = `INSERT INTO account_statements (owner, account_id, year_month, paid, paid_on)
SELECT ?1, ?2, ?5, 1, ?6 WHERE ${ALL_OPEN}
ON CONFLICT(owner, account_id, year_month) DO UPDATE SET paid = excluded.paid, paid_on = excluded.paid_on`

/** Remembers that the merchant key `?5` is the bill of card `?2`. */
export const REMEMBER_YES_SQL = `INSERT INTO capture_card_bills (owner, key, account_id, answer, updated_at)
SELECT ?1, ?5, ?2, 'yes', ?6 WHERE ${ALL_OPEN}
ON CONFLICT(owner, key) DO UPDATE SET account_id = excluded.account_id, answer = 'yes', updated_at = excluded.updated_at`

/**
 * The outcome of the pushes behind the decided payments. Neither the template nor the merchant learns anything: a
 * card's bill says nothing about what the wording's other pushes are. So their numbers and card digits go here too.
 */
export const CARD_BILL_OUTCOME_SQL = `UPDATE capture_events SET outcome = 'card-bill', ${EVENT_NUMBERS_SET}
WHERE owner = ?1 AND rec_id IN (SELECT value FROM json_each(?3)) AND outcome IS NULL AND ${ALL_OPEN}`

/**
 * The payments' copies of the bank's message, while the pushes' text is still there to compare with. The owner is
 * checked inside the list, so each payment is found by its id rather than among all of the owner's.
 */
export const CARD_BILL_FORGET_MESSAGE_SQL = `UPDATE recommendations SET merchant_raw = NULL
WHERE id IN (SELECT r.id FROM json_each(?3) j CROSS JOIN recommendations r WHERE r.id = j.value AND r.owner = ?1)
AND ${DESCRIPTION_IS_MESSAGE} AND ${ALL_OPEN}`

/** The pushes' text, blanked as for any decision. */
export const CARD_BILL_BLANK_SQL = `UPDATE capture_events SET ${EVENT_TEXT_SET}
WHERE owner = ?1 AND rec_id IN (SELECT value FROM json_each(?3)) AND ${EVENT_HAS_TEXT} AND ${ALL_OPEN}`

/** Last, since it is what changes the condition. */
export const DECIDE_CARD_BILL_SQL = `UPDATE recommendations SET state = 'dismissed', decided_at = ?5
WHERE owner = ?1 AND state = 'open' AND id IN (SELECT value FROM json_each(?3)) AND ${ALL_OPEN}`

/** One payment marked "not a card bill", while it is open. */
export const NOT_CARD_BILL_MARK_SQL = `UPDATE recommendations SET not_card_bill = 1
WHERE owner = ?1 AND id = ?2 AND state = 'open'`

/** A no for the merchant key `?3`, only when the payment `?2` was still open, so it goes with the mark above. */
export const REMEMBER_NO_SQL = `INSERT INTO capture_card_bills (owner, key, account_id, answer, updated_at)
SELECT ?1, ?3, NULL, 'no', ?4 WHERE EXISTS (SELECT 1 FROM recommendations WHERE owner = ?1 AND id = ?2 AND state = 'open')
ON CONFLICT(owner, key) DO UPDATE SET account_id = NULL, answer = 'no', updated_at = excluded.updated_at`

/**
 * The person's remembered answers for Settings, newest first, each yes with its card's name and whether it is still
 * active. A card deleted since leaves no account row, so the join gives no name.
 */
export const LIST_CARD_BILL_ANSWERS_SQL = `SELECT b.key, b.answer, b.updated_at, a.id AS account_id, a.name AS account_name,
  a.active
FROM capture_card_bills b
LEFT JOIN accounts a ON a.owner = b.owner AND a.id = b.account_id
WHERE b.owner = ?1
ORDER BY b.updated_at DESC, b.key
LIMIT ?2`

/** Forgets one answer. A payment marked "not a card bill" stays marked: that is the payment's own answer. */
export const FORGET_CARD_BILL_SQL = `DELETE FROM capture_card_bills WHERE owner = ?1 AND key = ?2`
