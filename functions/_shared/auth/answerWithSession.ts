import { hasStartedLedger, ownerOf } from '#src/domain/users.ts'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import type { Env } from '../env'
import { json } from '../http'
import type { NamedDevices } from '../push/namedDevices'
import {
  CARRY_NAMED_SUBSCRIPTIONS_SQL,
  CARRY_SUBSCRIPTIONS_SQL,
  DROP_REPLACED_SUBSCRIPTIONS_SQL,
} from '../push/pushSql'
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
 * A browser that signs in again goes on being told things: the devices its page names move to the new session, or, when
 * it does not say, those saved in the session whose cookie it still sends, live or over. Anyone else's saved in that one
 * end, as they would on signing out. What was replaced is written down, for the next try of a browser that never gets
 * this answer.
 * Failing is not worth the sign-in: the device is then left out of the list in Settings, which offers to turn it on.
 */
async function carryPushDevices(
  request: Request,
  db: D1Database,
  owner: string,
  newHash: string,
  named: NamedDevices,
): Promise<void> {
  const token = readSessionToken(request)
  const statements: D1PreparedStatement[] = []
  try {
    if (token !== null) {
      const oldHash = await hashSessionToken(token)
      statements.push(db.prepare(DROP_REPLACED_SUBSCRIPTIONS_SQL).bind(oldHash, owner))
      if (named === undefined) statements.push(db.prepare(CARRY_SUBSCRIPTIONS_SQL).bind(oldHash, newHash, owner))
      statements.push(db.prepare('UPDATE sessions SET replaces = ? WHERE token_hash = ?').bind(oldHash, newHash))
    }
    if (named !== undefined && named.length > 0)
      statements.push(db.prepare(CARRY_NAMED_SUBSCRIPTIONS_SQL).bind(newHash, owner, JSON.stringify(named)))
    if (statements.length > 0) await db.batch(statements)
  } catch {
    console.error('sign-in: the notifications of the session before were not carried over')
  }
}

/**
 * Makes a session for a person who has just signed in and answers with its cookie and their device mark. The caller has
 * settled who they are; nothing here checks it. `sessionHash` is the new session's row. `named` are the push devices the
 * page says are its own; what becomes of them is in no answer.
 *
 * The body names the `account`, the same value as in the status answer, so the page knows whose session it now has
 * before it asks for anything else, and `isNew` as there: the page remembers the button only of a sign-in with a ledger.
 * Both are read before the session is made, so a person who is gone leaves none behind.
 */
export async function answerWithSession(
  request: Request,
  env: Env,
  session: { userId: number; provider: string; surface: Surface },
  now: Date,
  named: NamedDevices,
): Promise<{ response: Response; sessionHash: string }> {
  const user = await createD1UserRepository(env).findUser(session.userId)
  if (user === null) throw signInSpent()
  const { token, tokenHash } = await createSession(env.DB, session, now)
  const owner = ownerOf(user)
  await carryPushDevices(request, env.DB, owner, tokenHash, named)
  const hostname = new URL(request.url).hostname
  const response = json({ ok: true, account: owner, isNew: !hasStartedLedger(user) })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', sessionCookie(hostname, token))
  const mark = await markFor(env, session.userId)
  if (mark !== null) response.headers.append('Set-Cookie', deviceMarkCookie(hostname, mark))
  return { response, sessionHash: tokenHash }
}
