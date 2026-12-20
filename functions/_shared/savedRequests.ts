/**
 * Which bulk creates were saved, by the key their page gave them (`src/domain/data/requestKey.ts`), and the rows each
 * one made.
 *
 * They are rows of `capture_events`, the table that already keeps "this arrived from that source, once" for pushes, by
 * its unique index on `(owner, source, replay_key)`. The source is a word no push can have, as `MALFORMED_SOURCE` is for
 * the counters, and the row has no recommendation, template, counter or text, so nothing that reads pushes finds it.
 * The index starts with the owner, so one person's key is never compared with another's. The row's own id is made here:
 * it is unique across owners, and one taken from the key would let a person learn that somebody else used it.
 */
import { HttpError } from './http'

const SAVED_REQUEST_SOURCE = '-bulk-create'

/**
 * How long a key is remembered. A browser sends a request again within moments of the connection dropping, or when a
 * device that slept in the middle of one wakes up, so a week is far past either. A row is about 300 bytes, one for each
 * hundred rows imported.
 */
export const KEEP_SAVED_REQUEST_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

/** The rows are the `rows` ids up to `lastId`: ids only go up, and nothing else inserts during a batch. */
export interface SavedRequest {
  lastId: number
  rows: number
  /** The hash of what was asked. */
  asked: string
}

const parseSaved = (row: { slots: string } | null | undefined): SavedRequest | null =>
  row ? (JSON.parse(row.slots) as SavedRequest) : null

export async function findSavedRequest(
  db: D1Database,
  owner: string,
  key: string,
): Promise<SavedRequest | null> {
  return parseSaved(
    await db
      .prepare('SELECT slots FROM capture_events WHERE owner = ? AND source = ? AND replay_key = ?')
      .bind(owner, SAVED_REQUEST_SOURCE, key)
      .first<{ slots: string }>(),
  )
}

/**
 * Goes in the batch that inserts the rows, right after them, so the key and its rows are saved together or not at all.
 * A second sending breaks the unique index here, which undoes the rows its own batch had inserted.
 */
export function saveRequestStatement(
  db: D1Database,
  owner: string,
  request: { key: string; rows: number; asked: string },
  now: Date,
): D1PreparedStatement {
  const at = now.toISOString()
  return db
    .prepare(
      `INSERT INTO capture_events
         (id, owner, key_id, source, replay_key, kind, occurred_at, local_date, offset_minutes, received_at, slots)
       SELECT ?1, ?2, ?3, ?3, ?4, ?3, ?5, ?6, 0, ?5,
         json_object('lastId', MAX(id), 'rows', ?7, 'asked', ?8) FROM transactions
       RETURNING slots`,
    )
    .bind(
      crypto.randomUUID(),
      owner,
      SAVED_REQUEST_SOURCE,
      request.key,
      at,
      at.slice(0, 10),
      request.rows,
      request.asked,
    )
}

/** What {@link saveRequestStatement} saved, read from its result in the batch. */
export function savedInBatch(result: D1Result | undefined): SavedRequest {
  const saved = parseSaved(result?.results[0] as { slots: string } | undefined)
  if (!saved) throw new Error('the saved request returned no row')
  return saved
}

/** Forgets the person's keys that are past their time. In the same batch, so that nothing else has to clean them up. */
export function forgetOldRequestsStatement(
  db: D1Database,
  owner: string,
  now: Date,
): D1PreparedStatement {
  return db
    .prepare('DELETE FROM capture_events WHERE owner = ? AND source = ? AND received_at < ?')
    .bind(owner, SAVED_REQUEST_SOURCE, new Date(now.getTime() - KEEP_SAVED_REQUEST_DAYS * DAY_MS).toISOString())
}

/** Says whether two requests ask for the same rows. Only the hash is kept. */
export async function hashOfRequest(asked: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(asked)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A key names one request. Answering other rows with the first ones' answer would lose them without a word. */
export const keyUsedForOtherRows = () => new HttpError(409, 'This request key was used for other transactions')
