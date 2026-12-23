import { EVENT_NUMBERS_SET, EVENT_TEXT_SET } from './captureEventsSql'

/*
 * The daily clean-up of capture, for every person at once and whoever they are: an owner from before the app's own
 * sign-in has no `users` row and is cleared like anybody else. There is no owner to start from, so each statement reads
 * a partial index that holds only rows still keeping something.
 */

/**
 * A push that arrived before `?1` and still holds text. Written as `idx_capture_events_text` is, so the planner reads
 * that index: only rows that still hold text, a couple of months of them at most.
 */
const OLD_TEXT = `e.received_at < ?1 AND (e.body IS NOT NULL OR e.body_excerpt IS NOT NULL OR e.merchant_raw IS NOT NULL)`

/** The payment's description is the start of this push's text, as the Worker cut it, rather than a shop's name. */
const COPIES_TEXT = `(substr(e.body, 1, 200) = r.merchant_raw OR substr(e.body_excerpt, 1, 200) = r.merchant_raw)`

/**
 * The payment's copy of a message whose text goes tonight. It is told by comparing with that text, so it runs before
 * `BLANK_OLD_TEXT_SQL` in the same batch; a shop's name is not the start of the message and stays. Any state: a decided
 * payment has no text left by now, but one that did would lose its copy too.
 */
export const FORGET_OLD_MESSAGES_SQL = `UPDATE recommendations SET merchant_raw = NULL WHERE id IN (
  SELECT r.id FROM capture_events e JOIN recommendations r ON r.id = e.rec_id AND r.owner = e.owner
  WHERE ${OLD_TEXT} AND ${COPIES_TEXT}
  LIMIT ?2)`

/**
 * The text of pushes older than `BODY_KEEP_DAYS`, whether or not their payment is decided. A push whose payment still
 * copies it waits for the next run: blanked first, the copy could never be told from a shop's name again. That happens
 * only past the limit of the statement before.
 */
export const BLANK_OLD_TEXT_SQL = `UPDATE capture_events SET ${EVENT_TEXT_SET} WHERE id IN (
  SELECT e.id FROM capture_events e WHERE ${OLD_TEXT}
  AND NOT EXISTS (SELECT 1 FROM recommendations r WHERE r.id = e.rec_id AND r.owner = e.owner AND ${COPIES_TEXT})
  LIMIT ?2)`

/**
 * The numbers and card digits of a payment decided before `?1`. The write that records what was learned clears them,
 * and learning is best effort, so a failed one leaves them. The decision must be a while back: learning reads them just
 * after it, and clearing them in between would teach less. Every route dates a decision; one that has no date, made by
 * hand, was decided after the payment came in, so that date stands in and the row is never kept for good.
 */
export const CLEAR_DECIDED_NUMBERS_SQL = `UPDATE capture_events SET ${EVENT_NUMBERS_SET} WHERE id IN (
  SELECT e.id FROM capture_events e JOIN recommendations r ON r.id = e.rec_id AND r.owner = e.owner
  WHERE (e.slots IS NOT NULL OR e.last4 IS NOT NULL OR e.account_digits IS NOT NULL)
  AND r.state <> 'open' AND COALESCE(r.decided_at, r.created_at) < ?1
  LIMIT ?2)`
