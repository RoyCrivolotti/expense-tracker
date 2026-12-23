/**
 * Sessions of the app's own sign-in, stored as the SHA-256 of the cookie's token so a copy of the database holds
 * nothing that can be replayed. A session lives at least 60 days from its last use, or 7 on a computer, which other
 * people may use, and never more than a year from its start.
 *
 * It ends in one of two ways, and the page treats them differently. One that ran out (or was never known) answers
 * `Keel-Session`, and the page keeps its saved copy read-only. One ended on purpose keeps its row, with `ended_at` and
 * one word of why, until the year is up, so every device still holding the cookie is told `Keel-Session-Ended` the
 * next time it reaches the server and drops what it kept. A session whose person is gone answers the same.
 *
 * The row of one that ran out stays until its year is up too: signing out everywhere, or removing the person, ends it
 * like any other, so a phone that comes back afterwards still drops its copy. Reading a session deletes nothing; the
 * daily clean-up (`endedSignIns.ts`) is what deletes rows.
 */
import type { User } from '#src/domain/users.ts'
import { userColumnsOf, userFromJoinedRow } from '../adapters/d1UserRepository'
import { HttpError } from '../http'
import { storedTimeMs } from '../storedTime'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
export const SESSION_LIFETIME_MS = 365 * DAY_MS

/**
 * Where a session is used, as the page that started the sign-in said: `web` is a phone or tablet browser or a Home
 * Screen app, `ios` the iPhone app, `computer` a browser on a computer. The server never guesses it from a request.
 */
export type Surface = 'web' | 'ios' | 'computer'

/** How many days a session may go unused, as the page is told it. */
export type SessionIdleDays = 7 | 60

interface IdleRule {
  idleDays: SessionIdleDays
  /** Only a request that says somebody is using the app is a use. Otherwise every request is one. */
  usesOnly: boolean
  /** The last use is written at most this often, so one request in many costs a write. */
  touchAfterMs: number
  /** How long after the last use that was written the session ends. */
  limitMs: number
}

/**
 * Each limit has the touch interval on top because a use that soon after the last one written is not written: without
 * it a session could end up to a day (or an hour, on a computer) short of its days from the real last use.
 *
 * A tab left open goes on asking for things with nobody there: the payments to review at midnight and after each push.
 * On a computer that would keep the session for ever, so there only a use moves the limit (`isUse`).
 */
const LONG: IdleRule = { idleDays: 60, usesOnly: false, touchAfterMs: DAY_MS, limitMs: 60 * DAY_MS + DAY_MS }
const SHORT: IdleRule = { idleDays: 7, usesOnly: true, touchAfterMs: HOUR_MS, limitMs: 7 * DAY_MS + HOUR_MS }

const IDLE_RULES: Record<Surface, IdleRule> = { web: LONG, ios: LONG, computer: SHORT }

export function isSurface(value: unknown): value is Surface {
  return typeof value === 'string' && Object.hasOwn(IDLE_RULES, value)
}

/** The rule for a stored surface. One this code does not know gets the short limit, never the long one. */
function idleRuleOf(surface: string): IdleRule {
  return isSurface(surface) ? IDLE_RULES[surface] : SHORT
}

/** Why a session was ended on purpose: the one word the sign-in screen is given, nothing more. */
export type EndedWhy = 'signed-out' | 'everywhere' | 'removed' | 'connected'

export type SessionRead =
  /** `provider` is the sign-in the session was made with. */
  | { kind: 'live'; tokenHash: string; user: User; idleDays: SessionIdleDays; provider: string }
  /** Never known, unused for too long, or a year old. */
  | { kind: 'unknown' }
  /** Ended on purpose, or its person is gone. `why` is null when nothing was recorded. */
  | { kind: 'ended'; why: EndedWhy | null }

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function hashSessionToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The one answer to a sign-in that cannot become a session, whatever the reason, so it says nothing of the person. */
export const signInSpent = () => new HttpError(401, 'That sign-in can no longer be used. Start again.')

/**
 * A new session for `userId`, made with `provider` on `surface`. Returns the token for the cookie, which is never
 * stored, and its hash, which is. 32 bytes from the platform's random source: a request cannot supply a token to be
 * adopted, so there is no session fixation. A person removed since they were found gets no session: a 401, not the
 * foreign key's error.
 */
export async function createSession(
  db: D1Database,
  session: { userId: number; provider: string; surface: Surface },
  now: Date = new Date(),
): Promise<{ token: string; tokenHash: string }> {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const tokenHash = await hashSessionToken(token)
  const at = now.toISOString()
  const made = await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at)
       SELECT ?, id, ?, ?, ?, ?, ?, ? FROM users WHERE id = ?
       RETURNING token_hash`,
    )
    .bind(
      tokenHash,
      session.provider,
      session.surface,
      at,
      at,
      new Date(now.getTime() + idleRuleOf(session.surface).limitMs).toISOString(),
      new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString(),
      session.userId,
    )
    .first()
  if (made === null) throw signInSpent()
  return { token, tokenHash }
}

interface SessionRow {
  session_user_id: number | null
  provider: string
  surface: string
  last_seen_at: string
  idle_expires_at: string
  expires_at: string
  ended_at: string | null
  ended_why: string | null
}

const ENDED_WHY: readonly string[] = ['signed-out', 'everywhere', 'removed', 'connected'] satisfies EndedWhy[]

/** Past a moment, or a moment that cannot be read: an unreadable date never keeps a session alive. */
function passed(
  stored: string,
  now: number,
): boolean {
  const at = storedTimeMs(stored)
  return Number.isNaN(at) || now >= at
}

/** Writes a use and moves the idle limit with it, unless the last one written is too recent, or this request is none. */
async function noteUse(
  db: D1Database,
  tokenHash: string,
  { surface, last_seen_at }: SessionRow,
  now: Date,
  isUse: boolean,
): Promise<void> {
  const { usesOnly, touchAfterMs, limitMs } = idleRuleOf(surface)
  if (usesOnly && !isUse) return
  if (now.getTime() - storedTimeMs(last_seen_at) < touchAfterMs) return
  await db
    .prepare(
      `UPDATE sessions SET last_seen_at = ?, idle_expires_at = ?
       WHERE token_hash = ? AND last_seen_at = ? AND ended_at IS NULL`,
    )
    .bind(now.toISOString(), new Date(now.getTime() + limitMs).toISOString(), tokenHash, last_seen_at)
    .run()
}

/**
 * The session `token` names, read in one statement by primary key together with its person. One that is a year old is
 * unknown whatever its row holds. A live session whose last written use is old enough has `last_seen_at` and its idle
 * limit moved, which is the whole of renewal: the token never rotates.
 * `isUse` says whether the request stands for somebody using the app; on a computer one that does not moves nothing.
 *
 * The renewal names the value it was decided on, so of two requests at that moment one writes.
 */
export async function readSession(
  db: D1Database,
  token: string,
  now: Date = new Date(),
  isUse = true,
): Promise<SessionRead> {
  const tokenHash = await hashSessionToken(token)
  const row = await db
    .prepare(
      `SELECT s.user_id AS session_user_id, s.provider, s.surface, s.last_seen_at, s.idle_expires_at, s.expires_at,
              s.ended_at, s.ended_why,
              ${userColumnsOf('u')}
       FROM sessions s LEFT JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<SessionRow>()
  if (!row) return { kind: 'unknown' }
  const at = now.getTime()
  if (passed(row.expires_at, at)) return { kind: 'unknown' }
  const user = userFromJoinedRow(row)
  if (row.ended_at !== null || row.session_user_id === null || user === null) {
    const why = row.ended_why !== null && ENDED_WHY.includes(row.ended_why) ? (row.ended_why as EndedWhy) : null
    return { kind: 'ended', why }
  }
  if (passed(row.idle_expires_at, at)) return { kind: 'unknown' }
  await noteUse(db, tokenHash, row, now, isUse)
  return { kind: 'live', tokenHash, user, idleDays: idleRuleOf(row.surface).idleDays, provider: row.provider }
}

/** Ends one session on purpose. A statement, so a route can put it in the batch that does the rest of its work. */
export function endSession(
  db: D1Database,
  tokenHash: string,
  why: EndedWhy,
  now: Date = new Date(),
): D1PreparedStatement {
  return db
    .prepare('UPDATE sessions SET ended_at = ?, ended_why = ? WHERE token_hash = ? AND ended_at IS NULL')
    .bind(now.toISOString(), why, tokenHash)
}

/** Ends every session of a person who stays: "sign out everywhere", an operator's decision, a removed sign-in. */
export function endAllSessions(
  db: D1Database,
  userId: number,
  why: EndedWhy,
  now: Date = new Date(),
): D1PreparedStatement {
  return db
    .prepare('UPDATE sessions SET ended_at = ?, ended_why = ? WHERE user_id = ? AND ended_at IS NULL')
    .bind(now.toISOString(), why, userId)
}

/**
 * Ends every session of a person who is about to be removed, and lets go of them: `user_id` becomes NULL and only the
 * ended mark is left until each row's year is up. It is the first statement of a removal, before the person's sign-ins
 * are moved or deleted and before their row goes: the sessions' foreign key refuses removing a person any session still
 * names. A session ended earlier keeps the word it was ended with. A proof goes from every one of them, ended or not: it
 * holds the provider's own id for the person, and the row outlives them.
 */
export function endSessionsOfRemovedPerson(
  db: D1Database,
  userId: number,
  why: Extract<EndedWhy, 'removed' | 'connected'>,
  now: Date = new Date(),
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE sessions SET user_id = NULL, ended_at = COALESCE(ended_at, ?), ended_why = COALESCE(ended_why, ?),
         proved_at = NULL, proved_provider = NULL, proved_subject = NULL
       WHERE user_id = ?`,
    )
    .bind(now.toISOString(), why, userId)
}

/**
 * Deletes the rows of sessions whose year is up, which `readSession` already answers as never known. One that a push
 * subscription still names waits for it: the row is the only record of when that device's sign-in ended.
 */
export function deleteSessionsPastTheirYear(
  db: D1Database,
  now: Date,
  maxRows: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM sessions WHERE token_hash IN (
         SELECT s.token_hash FROM sessions s WHERE julianday(s.expires_at) <= julianday(?1)
           AND NOT EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.session_hash = s.token_hash)
         LIMIT ?2)`,
    )
    .bind(now.toISOString(), maxRows)
}

/** How many sessions of the person are live now: not ended, not past their idle limit, not a year old. */
export async function liveSessionCount(
  db: D1Database,
  userId: number,
  now: Date = new Date(),
): Promise<number> {
  const { results } = await db
    .prepare('SELECT idle_expires_at, expires_at FROM sessions WHERE user_id = ? AND ended_at IS NULL')
    .bind(userId)
    .all<{ idle_expires_at: string; expires_at: string }>()
  const at = now.getTime()
  return results.filter((row) => !passed(row.idle_expires_at, at) && !passed(row.expires_at, at)).length
}
