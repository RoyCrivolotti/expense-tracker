import { ownerOf } from '#src/domain/users.ts'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import type { Env } from '../env'
import { json } from '../http'
import { CARRY_SUBSCRIPTIONS_SQL, DROP_REPLACED_SUBSCRIPTIONS_SQL } from '../push/pushSql'
import { deviceMarkCookie, deviceMarkFor } from './deviceMark'
import { readSessionToken, sessionCookie } from './sessionCookie'
import { createSession, hashSessionToken, signInSpent, type Surface } from './sessions'

/** The device mark that names the person who just signed in, or none while the counter has no key to make it with. */
async function markFor(
  env: Env,
  userId: number,
): Promise<string | null> {
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  return key === '' ? null : deviceMarkFor(key, userId)
}

/**
 * A browser that signs in again still sends the cookie of the session before, live or over, and its notifications were
 * saved in that one. The same person's go on in the new session; anyone else's end, as they would on signing out.
 * What was replaced is written down, for the next try of a browser that never gets this answer.
 * Failing is not worth the sign-in: the device is then left out of the list in Settings, which offers to turn it on.
 */
async function carryPushDevices(
  request: Request,
  db: D1Database,
  owner: string,
  newHash: string,
): Promise<void> {
  const token = readSessionToken(request)
  if (token === null) return
  const oldHash = await hashSessionToken(token)
  try {
    await db.batch([
      db.prepare(DROP_REPLACED_SUBSCRIPTIONS_SQL).bind(oldHash, owner),
      db.prepare(CARRY_SUBSCRIPTIONS_SQL).bind(oldHash, newHash, owner),
      db.prepare('UPDATE sessions SET replaces = ? WHERE token_hash = ?').bind(oldHash, newHash),
    ])
  } catch {
    console.error('sign-in: the notifications of the session before were not carried over')
  }
}

/**
 * Makes a session for a person who has just signed in and answers with its cookie and their device mark. The caller has
 * settled who they are; nothing here checks it. `sessionHash` is the new session's row.
 *
 * The body names the `account`, the same value as in the status answer, so the page knows whose session it now has
 * before it asks for anything else. It is read before the session is made, so a person who is gone leaves none behind.
 */
export async function answerWithSession(
  request: Request,
  env: Env,
  session: { userId: number; provider: string; surface: Surface },
  now: Date,
): Promise<{ response: Response; sessionHash: string }> {
  const user = await createD1UserRepository(env).findUser(session.userId)
  if (user === null) throw signInSpent()
  const { token, tokenHash } = await createSession(env.DB, session, now)
  const owner = ownerOf(user)
  await carryPushDevices(request, env.DB, owner, tokenHash)
  const hostname = new URL(request.url).hostname
  const response = json({ ok: true, account: owner })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', sessionCookie(hostname, token))
  const mark = await markFor(env, session.userId)
  if (mark !== null) response.headers.append('Set-Cookie', deviceMarkCookie(hostname, mark))
  return { response, sessionHash: tokenHash }
}
