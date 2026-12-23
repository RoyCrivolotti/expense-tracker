import type { SavedPayment } from '#src/domain/capture/corrections.ts'

/*
 * What a correction to a ledger row un-teaches (docs/CAPTURE-CORRECTIONS.md). Every statement is scoped by
 * owner. Rows are found through `idx_recommendations_txn` and the transactions' primary key, merchants through theirs.
 */

/**
 * The saved payments behind the rows `?2` (a JSON array of ids), with each row as it is now. Only a decision that voted
 * counts: an add or a link whose learning recorded its outcome, whose bank text is still kept. A payment whose learning
 * failed cast no vote, and one whose text was the bank's whole message has lost it since (`DESCRIPTION_IS_MESSAGE`).
 * Only a payment that was added or linked points at a row. `CROSS JOIN` keeps the ids first, so each is looked up
 * through `idx_recommendations_txn` rather than every payment of the owner being read.
 */
export const SAVED_PAYMENTS_SQL = `SELECT t.id, t.description, t.amount_cents, t.type, t.account_id, t.category_id,
r.merchant_raw, r.decided_at
FROM json_each(?2) j
CROSS JOIN recommendations r ON r.owner = ?1 AND r.txn_id = j.value
CROSS JOIN transactions t ON t.owner = ?1 AND t.id = r.txn_id
WHERE r.merchant_raw IS NOT NULL AND r.decided_at IS NOT NULL
AND EXISTS (SELECT 1 FROM capture_events e WHERE e.owner = ?1 AND e.rec_id = r.id
  AND (e.outcome = 'added-as-is' OR e.outcome = 'linked' OR e.outcome LIKE 'edited:%'))`

const FIELD = (name: string) => `json_extract(j.value, '$.${name}')`

/**
 * The votes `?2` (a JSON array of `MerchantChange` that take one back) taken from their rows, one per change. A row
 * that is not there is left alone, and one left with no vote goes in `DROP_EMPTY_MERCHANTS_SQL`.
 */
export const TAKE_VOTES_SQL = `UPDATE capture_merchants SET votes = votes - (SELECT COUNT(*) FROM json_each(?2) j
  WHERE ${FIELD('key')} = capture_merchants.key AND ${FIELD('amountCents')} = capture_merchants.amount_cents
  AND ${FIELD('description')} = capture_merchants.description)
WHERE owner = ?1 AND (key, amount_cents, description) IN
  (SELECT ${FIELD('key')}, ${FIELD('amountCents')}, ${FIELD('description')} FROM json_each(?2) j)`

/** A change no older than the row's latest vote, which therefore says what the row was last saved with. */
const LATEST = 'excluded.last_seen >= last_seen'

/**
 * The changes `?2` (a JSON array of `MerchantChange` that give a vote or keep one), one after another in their order.
 * Each sets the row's category, type and account only when it is at least as recent as the row's latest vote, and a
 * vote given moves the row's last sighting no earlier than it was. A change that keeps a vote on a row that is not
 * there inserts it with none, for `DROP_EMPTY_MERCHANTS_SQL`.
 */
export const GIVE_VOTES_SQL = `INSERT INTO capture_merchants
(owner, key, amount_cents, description, category_id, type, account_id, votes, last_seen)
SELECT ?1, ${FIELD('key')}, ${FIELD('amountCents')}, ${FIELD('description')}, ${FIELD('categoryId')}, ${FIELD('type')},
${FIELD('accountId')}, ${FIELD('by')}, ${FIELD('at')}
FROM json_each(?2) j WHERE true
ON CONFLICT (owner, key, amount_cents, description) DO UPDATE SET votes = votes + excluded.votes,
category_id = CASE WHEN ${LATEST} THEN excluded.category_id ELSE category_id END,
type = CASE WHEN ${LATEST} THEN excluded.type ELSE type END,
account_id = CASE WHEN ${LATEST} THEN excluded.account_id ELSE account_id END,
last_seen = CASE WHEN excluded.votes > 0 AND excluded.last_seen > last_seen THEN excluded.last_seen ELSE last_seen END`

/** The rows of the keys in `?2` that a correction left without a vote. */
export const DROP_EMPTY_MERCHANTS_SQL = `DELETE FROM capture_merchants WHERE owner = ?1 AND votes <= 0
AND key IN (SELECT json_extract(value, '$.key') FROM json_each(?2))`

/** One row of `SAVED_PAYMENTS_SQL`. */
export interface SavedPaymentRow {
  id: number
  description: string
  amount_cents: number
  type: string
  account_id: number
  category_id: number | null
  merchant_raw: string
  decided_at: string
}

export function toSavedPayment(row: SavedPaymentRow): SavedPayment {
  return {
    txnId: row.id,
    merchantRaw: row.merchant_raw,
    decidedAt: row.decided_at,
    row: {
      description: row.description,
      amountCents: row.amount_cents,
      type: row.type,
      accountId: row.account_id,
      categoryId: row.category_id,
    },
  }
}
