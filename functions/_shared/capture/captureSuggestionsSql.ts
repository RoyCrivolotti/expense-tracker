/*
 * What the list of recommendations reads to suggest what each payment becomes. One statement per table for a whole
 * page, with the page's ids and keys as one JSON value each, since a statement binds at most 100 values.
 */

/** The push that made recommendation `j.value`: never one that joined it, then the first to arrive. */
const FIRST_PUSH = `(SELECT id FROM capture_events WHERE owner = ?1 AND rec_id = j.value ORDER BY grouped, received_at, id LIMIT 1)`

/**
 * The slots of the push behind each recommendation of a page, and what its template has learned. A recommendation
 * with several pushes is read through the one that made it, the push learning teaches. `known` is null when the push has
 * no template or it was evicted. `body` is that push's stored text, null once it is blanked. A recommendation no push made has no row. The page's ids drive the read (`CROSS JOIN`
 * keeps that order), so it never walks the person's other events.
 */
export const SUGGESTION_EVENTS_SQL = `SELECT j.value AS rec_id, e.slots, e.body, t.skeleton, t.template_id AS known, t.accepts,
t.amount_slot, t.amount_mark, t.type, t.account_id, t.ignored_at
FROM json_each(?2) j
CROSS JOIN capture_events e
LEFT JOIN capture_templates t ON t.owner = ?1 AND t.template_id = e.template_id
WHERE e.owner = ?1
AND e.id = ${FIRST_PUSH}`

/**
 * The other pushes of each recommendation of a page, the ones that joined it after the push that made it, with what
 * their templates have learned. Read for the direction alone, so no text. Most recommendations have none.
 */
export const JOINED_EVENTS_SQL = `SELECT j.value AS rec_id, e.slots, t.template_id AS known, t.accepts,
t.amount_slot, t.amount_mark, t.type, t.account_id, t.ignored_at
FROM json_each(?2) j
CROSS JOIN capture_events e
LEFT JOIN capture_templates t ON t.owner = ?1 AND t.template_id = e.template_id
WHERE e.owner = ?1 AND e.rec_id = j.value
AND e.id <> ${FIRST_PUSH}`

/**
 * Every merchant row the person holds, at any price and at each one, most recently used first: ?2 is how many they may
 * hold (`MAX_CAPTURE_MERCHANTS`), so the read is bounded by the cap the table is kept to. All of them and not only a
 * page's own keys, because which other texts are the same shop (`shopKeyOf`) is worked out from the keys and cannot be
 * asked of an index: a payment company's mark in front of a shop's name is any text at all.
 */
export const MERCHANT_ROWS_SQL = `SELECT key, amount_cents, description, category_id, votes, last_seen FROM capture_merchants
WHERE owner = ?1 ORDER BY last_seen DESC LIMIT ?2`
