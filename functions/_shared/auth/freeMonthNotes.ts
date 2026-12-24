/**
 * The one thing Keel keeps of a removed person, on purpose: for each of their sign-ins, that it had a free month and
 * when the month began, for a year (`free_month_notes`, migration 0054). A sign-in that comes back within the year gets
 * no new month, and keeps what is left of the old one; after the year the note is deleted and the sign-in is new again.
 *
 * A note is keyed by a keyed one-way hash (HMAC-SHA-256 under `FREE_MONTH_NOTE_KEY`) of the provider and the provider's
 * own id for the account. Without the key the hash leads nowhere, and the row holds no number, owner or address.
 * The same statements serve removing a whole person and, when it is built, removing one sign-in from an account: either
 * way that sign-in had the account's month.
 */
import type { MonthAtStart } from '#src/domain/ports/userRepository.ts'
import { hasStartedLedger, type User } from '#src/domain/users.ts'
import { endOfItsDay, freeMonthOf, yearAfter, type FreeMonth } from '../entitlement/freeMonth'
import { HttpError } from '../http'

/** A sign-in as its provider knows it. `subject` never leaves the server and is never stored here. */
export interface SignInId {
  provider: string
  subject: string
}

/** Shorter than this is a mistake, not a key. */
const MIN_KEY_LENGTH = 32

/** Why the key cannot be used. */
export type KeyRefusal = 'unset' | 'short' | 'wrong' | 'unrecorded'

const SAYS: Record<KeyRefusal, string> = {
  unset: 'FREE_MONTH_NOTE_KEY is not set',
  short: `FREE_MONTH_NOTE_KEY is too short to be a key (under ${MIN_KEY_LENGTH} characters)`,
  wrong: 'FREE_MONTH_NOTE_KEY is not the key this database keeps its free-month notes under',
  unrecorded: 'this database has no free-month key recorded yet',
}

/** The key cannot be used, and why. Thrown before any note is read or written. */
export class NoteKeyRefused extends Error {
  readonly why: KeyRefusal
  constructor(why: KeyRefusal) {
    super(SAYS[why])
    this.name = 'NoteKeyRefused'
    this.why = why
  }
}

/**
 * How a caller uses the key. `record` writes its check value when the database has none, for the first start or removal;
 * `read` takes the key when none is recorded, since no note can exist then, and writes nothing; `recorded` refuses a
 * database with none, for the operator's command, which must never be the one to record a key.
 */
export type KeyUse = 'record' | 'read' | 'recorded'

const CHECK_WORD = 'keel-free-month-key-check'

/**
 * The key, checked against the one this database's notes are kept under (`free_month_key`), or `NoteKeyRefused` with an
 * error in the log. A key that is set but not that one would write notes nobody finds, and read none, so it is refused
 * the same as a missing one. Asked only where a free month is given or a note is written or read, which only a person of
 * the app's own sign-in reaches, so the old address never asks.
 */
export async function noteKey(
  env: { DB: D1Database; FREE_MONTH_NOTE_KEY?: string | undefined },
  use: KeyUse,
): Promise<string> {
  const key = (env.FREE_MONTH_NOTE_KEY ?? '').trim()
  const refuse = (why: KeyRefusal) => {
    console.error(`free month: ${SAYS[why]}; no month is given and no note written or read`)
    return new NoteKeyRefused(why)
  }
  if (key === '') throw refuse('unset')
  if (key.length < MIN_KEY_LENGTH) throw refuse('short')
  const check = await keyedHex(key, CHECK_WORD)
  let recorded = await recordedChecks(env.DB)
  if (recorded.length === 0 && use === 'recorded') throw refuse('unrecorded')
  if (recorded.length === 0 && use === 'read') return key
  if (recorded.length === 0) {
    // Into an empty table only, in one statement, so of two first uses at once one key is recorded.
    await env.DB.prepare(
      `INSERT INTO free_month_key (check_value, recorded_at)
       SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM free_month_key)`,
    )
      .bind(check, new Date().toISOString())
      .run()
    recorded = await recordedChecks(env.DB)
  }
  // More than one row is no state this code leaves, and is refused rather than guessed at.
  if (recorded.length !== 1 || recorded[0] !== check) throw refuse('wrong')
  return key
}

async function recordedChecks(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare('SELECT check_value FROM free_month_key').all<{ check_value: string }>()
  return results.map((row) => row.check_value)
}

/** The refusal a route answers when the key cannot be used: nothing is given away and nothing is written. */
export function notSetUp(): HttpError {
  return new HttpError(503, 'The free month is not set up on this server', {}, 'not_set_up')
}

const HEX = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')

async function keyedHex(
  key: string,
  text: string,
): Promise<string> {
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return HEX(new Uint8Array(await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(text))))
}

/** The hash a sign-in's note is kept under. The provider is part of it, so the same id at two providers is two notes. */
export function accountHash(
  key: string,
  { provider, subject }: SignInId,
): Promise<string> {
  return keyedHex(key, `keel-free-month\n${provider}\n${subject}`)
}

/** The person's sign-ins, in a fixed order. */
export async function signInsOf(
  db: D1Database,
  userId: number,
): Promise<SignInId[]> {
  const { results } = await db
    .prepare('SELECT provider, subject FROM user_identities WHERE user_id = ? ORDER BY provider, subject')
    .bind(userId)
    .all<SignInId>()
  return results
}

/**
 * The begin of the earliest month noted for any of `signIns` whose note is still kept at `now`, or null. A note past its
 * day counts as gone, whether or not the daily clean-up has deleted it yet.
 */
export async function notedBeganAt(
  db: D1Database,
  key: string,
  signIns: readonly SignInId[],
  now: Date,
): Promise<string | null> {
  if (signIns.length === 0) return null
  const hashes = await Promise.all(signIns.map((signIn) => accountHash(key, signIn)))
  const row = await db
    .prepare(
      `SELECT began_at FROM free_month_notes
       WHERE account_hash IN (SELECT value FROM json_each(?)) AND delete_at > ?
       ORDER BY began_at LIMIT 1`,
    )
    .bind(JSON.stringify(hashes), now.toISOString())
    .first<{ began_at: string }>()
  return row?.began_at ?? null
}

/** `endOfItsDay` of a stored moment, as SQL. */
const END_OF_ITS_DAY = (column: string) => `(date(${column}) || 'T23:59:59.999Z')`

/**
 * One statement per sign-in, for the batch that removes it: it notes the month the person's row holds at that moment,
 * and nothing when none began. So a start that lands between the reads and the batch is noted too, and a person who
 * never started leaves nothing. A note already kept for the sign-in keeps the earlier begin and the later day to go.
 * Run before the person's row is deleted, in the same batch.
 *
 * Both times are moved to the end of their UTC day (`endOfItsDay`), so a note matches no person's row in an export, nor
 * a removal's log line, to the millisecond. That only adds: somebody back within the year keeps a month that ends on the
 * same date, no earlier than theirs did, and a note is kept no less than a year.
 */
export async function noteStatements(
  db: D1Database,
  key: string,
  userId: number,
  signIns: readonly SignInId[],
  now: Date,
): Promise<D1PreparedStatement[]> {
  const deleteAt = endOfItsDay(yearAfter(now)).toISOString()
  return Promise.all(
    signIns.map(async (signIn) =>
      db
        .prepare(
          `INSERT INTO free_month_notes (account_hash, began_at, delete_at)
           SELECT ?, ${END_OF_ITS_DAY('free_month_began_at')}, ? FROM users
           WHERE id = ? AND free_month_began_at IS NOT NULL
           ON CONFLICT (account_hash) DO UPDATE
             SET began_at = MIN(began_at, excluded.began_at), delete_at = MAX(delete_at, excluded.delete_at)`,
        )
        .bind(await accountHash(key, signIn), deleteAt, userId),
    ),
  )
}

/** The condition, for a removal's guard, that the person still has exactly `signIns`: one added meanwhile has no note. */
export function sameSignInsSql(
  userId: number,
  signIns: readonly SignInId[],
): { sql: string; params: (string | number)[] } {
  const ids = JSON.stringify(signIns.map(({ provider, subject }) => `${provider}:${subject}`))
  return {
    sql:
      '(SELECT COUNT(*) FROM user_identities WHERE user_id = ?) = ? AND NOT EXISTS (SELECT 1 FROM user_identities ' +
      "WHERE user_id = ? AND provider || ':' || subject NOT IN (SELECT value FROM json_each(?)))",
    params: [userId, signIns.length, userId, ids],
  }
}

/**
 * The month a start gives somebody whose sign-ins are `signIns`: the one noted for them when there is one, running or
 * over, else a new one from `now`. Over, the clock starts at `now`, so the 90 days before deletion count from the start
 * and not from a month that ended long ago. Throws `NoteKeyRefused` without a key that can be used, whether or not a
 * note exists, and records the key when it is the database's first.
 */
export async function monthAtStart(
  env: { DB: D1Database; FREE_MONTH_NOTE_KEY?: string | undefined },
  signIns: readonly SignInId[],
  now: Date,
): Promise<MonthAtStart> {
  const noted = await notedBeganAt(env.DB, await noteKey(env, 'record'), signIns, now)
  const beganAt = noted ?? now.toISOString()
  return { beganAt, notEntitledSince: freeMonthOf(beganAt, now).state === 'over' ? now.toISOString() : null }
}

/**
 * The free month for the status answer: the person's own once they have started. Before that, the month noted for one
 * of their sign-ins, running or over, or `none`, a new person whose month begins when they press Start. So the page
 * never promises a month by itself. Throws when it cannot tell, a key that cannot be used included.
 */
export async function freeMonthFor(
  env: { DB: D1Database; FREE_MONTH_NOTE_KEY?: string | undefined },
  user: User,
  now: Date,
): Promise<FreeMonth> {
  if (hasStartedLedger(user)) return freeMonthOf(user.freeMonthBeganAt, now)
  const key = await noteKey(env, 'read')
  return freeMonthOf(await notedBeganAt(env.DB, key, await signInsOf(env.DB, user.id), now), now)
}

/** The daily clean-up's statement: deletes the notes whose day has come, at most `maxRows` of them. */
export function deleteNotesPastTheirDay(
  db: D1Database,
  now: Date,
  maxRows: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM free_month_notes WHERE account_hash IN
         (SELECT account_hash FROM free_month_notes WHERE delete_at <= ? ORDER BY delete_at LIMIT ?)`,
    )
    .bind(now.toISOString(), maxRows)
}
