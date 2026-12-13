import { deviceMarkCookie, deviceMarkFor } from '#functions/_shared/auth/deviceMark.ts'
import { sameBytes } from '#functions/_shared/auth/sameBytes.ts'
import { sessionCookie } from '#functions/_shared/auth/sessionCookie.ts'
import { createSession, type Surface } from '#functions/_shared/auth/sessions.ts'
import { RANDOM_TOKEN, pkceChallenge, takeHandover, type HandedOver } from '#functions/_shared/auth/signInFlows.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

const MAX_BODY_BYTES = 512

interface RedeemRequest {
  /** The code the callback put in the page's address. */
  handover: string
  /** The page's own secret, whose SHA-256 the start was given as its challenge. */
  verifier: string
}

function readRedeem(body: unknown): RedeemRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => name !== 'handover' && name !== 'verifier')
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  if (typeof fields.handover !== 'string' || !RANDOM_TOKEN.test(fields.handover)) {
    throw new HttpError(400, 'handover must be the code the sign-in returned')
  }
  if (typeof fields.verifier !== 'string' || !RANDOM_TOKEN.test(fields.verifier)) {
    throw new HttpError(400, 'verifier must be 32 bytes in base64url')
  }
  return { handover: fields.handover, verifier: fields.verifier }
}

type Checked =
  | { ok: true; userId: number; provider: string; surface: Surface }
  /** Which check the spent hand-over failed, for the log. */
  | { ok: false; check: 'unknown' | 'late' | 'mode' | 'verifier' | 'person' | 'surface' }

async function check(
  handedOver: HandedOver | null,
  verifier: string,
  now: Date,
): Promise<Checked> {
  if (handedOver === null) return { ok: false, check: 'unknown' }
  if (!(Date.parse(handedOver.expiresAt) > now.getTime())) return { ok: false, check: 'late' }
  // A link or a proof is finished at a signed-in route of its own; the public redeem only signs in.
  if (handedOver.mode !== 'sign-in') return { ok: false, check: 'mode' }
  const encode = (text: string) => new TextEncoder().encode(text)
  if (!sameBytes(encode(await pkceChallenge(verifier)), encode(handedOver.challenge))) {
    return { ok: false, check: 'verifier' }
  }
  if (handedOver.userId === null) return { ok: false, check: 'person' }
  const surface = handedOver.surface
  if (surface !== 'web' && surface !== 'ios') return { ok: false, check: 'surface' }
  return { ok: true, userId: handedOver.userId, provider: handedOver.provider, surface }
}

/** The device mark that names the person who just signed in, or none while the counter has no key to make it with. */
async function markFor(
  env: Env,
  userId: number,
): Promise<string | null> {
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  return key === '' ? null : deviceMarkFor(key, userId)
}

/**
 * `POST /api/auth/redeem {handover, verifier}`: the only place a sign-in with a provider becomes a session. The
 * hand-over is read and deleted by one statement, so it works once whatever happens next; the verifier must be the one
 * whose hash the start was given, compared in constant time, so a hand-over copied out of an address is no use to
 * anyone but the page that started the trip. A same-origin JSON request, like the start. Answers with the session
 * cookie and the device mark that puts this browser's next start in the lane of those who have signed in before,
 * counted as this person.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  const asked = readRedeem(await readJson<unknown>(request, MAX_BODY_BYTES))
  const now = new Date()
  const checked = await check(await takeHandover(env.DB, asked.handover), asked.verifier, now)
  if (!checked.ok) {
    // eslint-disable-next-line no-console
    console.log({ event: 'sign-in-redeem', outcome: 'refused', check: checked.check })
    throw new HttpError(401, 'That sign-in can no longer be used. Start again.')
  }
  const { userId } = checked
  const { token } = await createSession(env.DB, { userId, provider: checked.provider, surface: checked.surface }, now)
  const hostname = new URL(request.url).hostname
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', sessionCookie(hostname, token))
  const mark = await markFor(env, userId)
  if (mark !== null) response.headers.append('Set-Cookie', deviceMarkCookie(hostname, mark))
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-redeem', outcome: 'signed-in', user: userId })
  return response
}
