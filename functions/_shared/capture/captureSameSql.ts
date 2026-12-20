import { DESCRIPTION_IS_MESSAGE, EVENT_NUMBERS_SET, EVENT_TEXT_SET } from './captureEventsSql'

/*
 * What "Same payment?" reads on every list read, and what its two answers write. Every statement starts from the owner; a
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

export const COUNT_SAME_ANSWERS_SQL = `SELECT COALESCE(SUM(same), 0) AS yes, COALESCE(SUM(1 - same), 0) AS no
FROM capture_same_answers WHERE owner = ?1`

const OPEN_AS_READ = (
  id: string,
  amount: string,
  text: string,
) => `EXISTS (SELECT 1 FROM recommendations WHERE owner = ?1 AND id = ${id} AND state = 'open'
  AND amount_cents IS ${amount} AND merchant_raw IS ${text})`

const ANSWER = `INSERT INTO capture_same_answers (owner, item_a, item_b, same, answered_at)
SELECT ?1, ?3, ?4, ?5, ?6 WHERE ${OPEN_AS_READ('?2', '?7', '?8')}`

/** An answer about two waiting payments, while both are still open and as they were read. */
export const ANSWER_PAYMENTS_SQL = `${ANSWER}
AND ${OPEN_AS_READ('?9', '?10', '?11')}
ON CONFLICT (owner, item_a, item_b) DO NOTHING`

/** An answer about a waiting payment and an entry, which must also still be answered for by the same payment, or by none. */
export const ANSWER_ENTRY_SQL = `${ANSWER}
AND EXISTS (SELECT 1 FROM transactions WHERE owner = ?1 AND id = ?9 AND cancelled = 0
  AND amount_cents = ?10 AND description = ?11)
AND (SELECT id FROM recommendations WHERE owner = ?1 AND txn_id = ?9) IS ?12
ON CONFLICT (owner, item_a, item_b) DO NOTHING`

/**
 * What the rest of a yes is guarded by: the yes is there and the payment `?2` is still open. Only the batch that wrote
 * the yes can see both, since its last statement closes the payment.
 */
const JUST_ANSWERED = `EXISTS (SELECT 1 FROM capture_same_answers WHERE owner = ?1 AND item_a = ?3 AND item_b = ?4 AND same = 1)
AND EXISTS (SELECT 1 FROM recommendations WHERE owner = ?1 AND id = ?2 AND state = 'open')`

/** The payment that stays takes the merchant of the one that goes. */
export const SAME_NAME_SQL = `UPDATE recommendations SET merchant_raw = ?6
WHERE owner = ?1 AND id = ?5 AND ${JUST_ANSWERED}`

/**
 * The copy of the bank's message on the payment that goes, before its pushes move or lose their text. On a yes between
 * two waiting payments the text stays on those pushes, which now belong to the payment that stays.
 */
export const SAME_FORGET_MESSAGE_SQL = `UPDATE recommendations SET merchant_raw = NULL
WHERE owner = ?1 AND id = ?2 AND ${JUST_ANSWERED} AND ${DESCRIPTION_IS_MESSAGE}`

/** The pushes of the payment that goes join the waiting payment that stays, as a push joined on arrival does. */
export const JOIN_WAITING_SQL = `UPDATE capture_events SET rec_id = ?5, grouped = 1
WHERE owner = ?1 AND rec_id = ?2 AND ${JUST_ANSWERED}`

/**
 * The same for an entry's payment, which is decided already: so are its new pushes, and their text, numbers and card
 * digits have done their job, since nothing learns from them.
 */
export const JOIN_DECIDED_SQL = `UPDATE capture_events SET rec_id = ?5, grouped = 1, outcome = 'same', ${EVENT_TEXT_SET},
  ${EVENT_NUMBERS_SET}
WHERE owner = ?1 AND rec_id = ?2 AND ${JUST_ANSWERED}`

/**
 * The pushes of a payment about to answer for an entry typed by hand lose their text, as on any decision. Their numbers go
 * once the link has been learned from (`RECORD_OUTCOME_SQL`).
 */
export const SAME_BLANK_SQL = `UPDATE capture_events SET ${EVENT_TEXT_SET}
WHERE owner = ?1 AND rec_id = ?2 AND ${JUST_ANSWERED}`

/** Last in the batch: the payment leaves the list, answering for the entry `?5` when that was typed by hand. */
export const CLOSE_SAME_SQL = `UPDATE recommendations
SET state = CASE WHEN ?5 IS NULL THEN 'dismissed' ELSE 'submitted' END, txn_id = ?5, decided_at = ?6
WHERE owner = ?1 AND id = ?2 AND ${JUST_ANSWERED}`
