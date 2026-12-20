/**
 * The proof that it is really the person, and not someone with only a session of theirs: one that was stolen, or left open
 * on a device. Every change to who can get into an account (adding a sign-in, removing one, deleting the account) needs
 * one: a fresh trip through the sign-in the account was made with, its first. It does not stop code running in the app's
 * own page, which can take that trip without the person seeing it (docs/SIGN-IN-CHANGES.md).
 *
 * A proof is three columns on the row of the session that made it, so it counts in that session alone and ends with it.
 * It counts for under ten minutes, by the server's clock, and for one change: `changeWithProof` is the one way to act on
 * it, and clears it in the batch that makes the change. `requireProof` only looks, for a route that must refuse before
 * it starts something; what was looked at may be gone by the time anything is written, so looking never replaces acting
 * through `changeWithProof`.
 *
 * Both callers come behind the middleware, which has refused a session that ended, ran out or has no person left. The
 * statements here ask again whether it was ended, so a "sign out everywhere" that lands while a request runs still wins.
 * They also ask again whether the session ran out, since the row of one that did stays.
 */
import { guardSql, isGuardFailure } from '../batchGuard'
import { HttpError } from '../http'
import { liveSessionSql } from './liveSession'

export const PROOF_LIFETIME_MS = 10 * 60 * 1000

/** A sign-in as the provider names it. The subject never leaves the server. */
export interface SignInKey {
  provider: string
  subject: string
}

/**
 * The sign-in the person's account was made with, read from the stored mark and never from dates. Null for someone who
 * has none, such as a person whose first sign-in no longer exists: nothing is promoted in its place, so they can prove
 * nothing.
 */
export async function firstSignIn(
  db: D1Database,
  userId: number,
): Promise<SignInKey | null> {
  return db
    .prepare('SELECT provider, subject FROM user_identities WHERE user_id = ? AND is_first = 1')
    .bind(userId)
    .first<SignInKey>()
}

/**
 * Stamps a fresh proof, made with `signIn`, on one session: the only statement that writes one. False, and nothing
 * written, when the session is over or `signIn` is not the first sign-in of the person it belongs to.
 */
export async function stampProof(
  db: D1Database,
  sessionHash: string,
  signIn: SignInKey,
  now: Date = new Date(),
): Promise<boolean> {
  const stamped = await db
    .prepare(
      `UPDATE sessions SET proved_at = ?1, proved_provider = ?2, proved_subject = ?3
       WHERE token_hash = ?4
         AND EXISTS (SELECT 1 FROM sessions s WHERE s.token_hash = ?4 AND ${liveSessionSql('?1')})
         AND EXISTS (SELECT 1 FROM user_identities i
                     WHERE i.provider = ?2 AND i.subject = ?3 AND i.user_id = sessions.user_id AND i.is_first = 1)
       RETURNING token_hash`,
    )
    .bind(now.toISOString(), signIn.provider, signIn.subject, sessionHash)
    .first()
  return stamped !== null
}

/**
 * Whether the session `?1`, live at `?3`, holds a proof made after `?2`. `stampProof` writes every `proved_at` in the one
 * format compared here, so as text it compares as a moment; one written any other way sorts as older and does not count.
 */
const HOLDS_PROOF = `token_hash = ?1 AND proved_at > ?2
  AND EXISTS (SELECT 1 FROM sessions s WHERE s.token_hash = ?1 AND ${liveSessionSql('?3')})
  AND EXISTS (SELECT 1 FROM user_identities i
              WHERE i.provider = sessions.proved_provider AND i.subject = sessions.proved_subject
                AND i.user_id = sessions.user_id AND i.is_first = 1)`

const oldestThatCounts = (now: Date) => new Date(now.getTime() - PROOF_LIFETIME_MS).toISOString()

async function holdsProof(
  db: D1Database,
  sessionHash: string,
  now: Date,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS held FROM sessions WHERE ${HOLDS_PROOF}`)
    .bind(sessionHash, oldestThatCounts(now), now.toISOString())
    .first()
  return row !== null
}

/**
 * Clears proofs too old to count, on any session: what they hold is the provider's own id for the person. It finds
 * exactly those `HOLDS_PROOF` refuses for their age, so one stamped while it runs is left.
 */
export function clearSpentProofs(
  db: D1Database,
  now: Date,
  maxRows: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE sessions SET proved_at = NULL, proved_provider = NULL, proved_subject = NULL
       WHERE token_hash IN (SELECT token_hash FROM sessions WHERE proved_at <= ?1 LIMIT ?2)`,
    )
    .bind(oldestThatCounts(now), maxRows)
}

/** A 409 and never a 401 or 403, which the page reads as "refused, drop your saved copies". */
const proofRequired = () => new HttpError(409, 'Confirm it is you first', {}, 'proof_required')

/** Refuses, with 409 `proof_required`, a session that holds no proof that counts. It leaves the proof where it is. */
export async function requireProof(
  db: D1Database,
  sessionHash: string,
  now: Date = new Date(),
): Promise<void> {
  if (!(await holdsProof(db, sessionHash, now))) throw proofRequired()
}

/**
 * Makes `change` and uses the session's proof up, in one batch, or does neither. The proof is cleared first, by a
 * statement that finds it only while it counts, and the guard after it undoes the batch when there was none to clear: of
 * two changes sent at once on one proof, the second finds it gone and is refused with 409 `proof_required`. A change
 * that fails for a reason of its own fails as it would alone, and keeps the proof. Answers the results of `change`.
 */
export async function changeWithProof<T = Record<string, unknown>>(
  db: D1Database,
  sessionHash: string,
  now: Date,
  change: readonly D1PreparedStatement[],
): Promise<D1Result<T>[]> {
  const clear = db
    .prepare(`UPDATE sessions SET proved_at = NULL, proved_provider = NULL, proved_subject = NULL WHERE ${HOLDS_PROOF}`)
    .bind(sessionHash, oldestThatCounts(now), now.toISOString())
  try {
    const results = await db.batch<T>([clear, db.prepare(guardSql('changes() = 1')), ...change])
    return results.slice(2)
  } catch (error) {
    // The change may hold guards of its own, whose failure reads the same: it is this one only if the proof is gone.
    if (isGuardFailure(error) && !(await holdsProof(db, sessionHash, now))) throw proofRequired()
    throw error
  }
}
