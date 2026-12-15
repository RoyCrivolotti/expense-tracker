import type { Env } from '../env'
import { json } from '../http'
import { deviceMarkCookie, deviceMarkFor } from './deviceMark'
import { sessionCookie } from './sessionCookie'
import { createSession, type Surface } from './sessions'

/** The device mark that names the person who just signed in, or none while the counter has no key to make it with. */
async function markFor(
  env: Env,
  userId: number,
): Promise<string | null> {
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  return key === '' ? null : deviceMarkFor(key, userId)
}

/**
 * Makes a session for a person who has just signed in and answers with its cookie and their device mark. The caller has
 * settled who they are; nothing here checks it. `sessionHash` is the new session's row.
 */
export async function answerWithSession(
  request: Request,
  env: Env,
  session: { userId: number; provider: string; surface: Surface },
  now: Date,
): Promise<{ response: Response; sessionHash: string }> {
  const { token, tokenHash } = await createSession(env.DB, session, now)
  const hostname = new URL(request.url).hostname
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', sessionCookie(hostname, token))
  const mark = await markFor(env, session.userId)
  if (mark !== null) response.headers.append('Set-Cookie', deviceMarkCookie(hostname, mark))
  return { response, sessionHash: tokenHash }
}
