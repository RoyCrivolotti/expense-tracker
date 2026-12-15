/**
 * Spending a hand-over code, for the two routes that take one: the public redeem, which makes a session, and the
 * signed-in finish, which stamps a proof. Each says which modes it takes, and what was started for anything else is
 * refused there.
 */
import { HttpError } from '../http'
import { sameBytes } from './sameBytes'
import { RANDOM_TOKEN, pkceChallenge, takeHandover, type FlowMode, type HandedOver } from './signInFlows'

export const MAX_HANDOVER_BYTES = 512

export interface HandoverRequest {
  /** The code the callback put in the page's address. */
  handover: string
  /** The page's own secret, whose SHA-256 the start was given as its challenge. */
  verifier: string
}

export function readHandover(body: unknown): HandoverRequest {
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

export type Spent =
  | { ok: true; handedOver: HandedOver }
  /** Which check the spent hand-over failed, for the log. */
  | { ok: false; check: 'unknown' | 'late' | 'mode' | 'verifier' }

/**
 * Reads and deletes the trip the code names in one statement, so a code works once whatever is then found wrong with
 * it, and checks that it is in time, was started for one of `modes`, and comes with the verifier of the page that
 * started it, compared in constant time.
 */
export async function spendHandover(
  db: D1Database,
  asked: HandoverRequest,
  modes: readonly FlowMode[],
  now: Date,
): Promise<Spent> {
  const handedOver = await takeHandover(db, asked.handover)
  if (handedOver === null) return { ok: false, check: 'unknown' }
  if (!(Date.parse(handedOver.expiresAt) > now.getTime())) return { ok: false, check: 'late' }
  if (!(modes as readonly string[]).includes(handedOver.mode)) return { ok: false, check: 'mode' }
  const encode = (text: string) => new TextEncoder().encode(text)
  if (!sameBytes(encode(await pkceChallenge(asked.verifier)), encode(handedOver.challenge))) {
    return { ok: false, check: 'verifier' }
  }
  return { ok: true, handedOver }
}
