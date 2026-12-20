/**
 * One row per trip to a provider (`sign_in_flows`), keyed by the SHA-256 of the `state` sent with it, so a copy of the
 * database holds no state that could be replayed. A trip has ten minutes to come back.
 *
 * `started` (written by the start) → `returning` (claimed by the callback, once: a second arrival changes nothing) →
 * `returned` (the person is known, and the row holds the hash of the hand-over code for two minutes). A failed trip's
 * row is deleted. `mode` is written at the start and nothing in a callback's request can change it.
 *
 * A trip that signs in finds or creates a person, and its row then names them. One that confirms it is the person
 * (`prove`) or is to add a sign-in (`link`) was started from a live session, named on the row with its person; its row
 * then holds the provider's own id of the sign-in that came back, and no person, so it can sign nobody in. Its address
 * and Apple's token are not kept: nothing uses them, and a trip nobody finishes stays until a later start or the daily clean-up clears it.
 */
import { base64urlEncode } from '../es256'
import type { Surface } from './sessions'
import type { SignInProvider } from './providers/providerSettings'

/** How long a trip to the provider may take. Apple's code lives five minutes; the person may take longer to choose. */
export const FLOW_LIFETIME_MS = 10 * 60 * 1000
/** How long the page has to redeem the hand-over code once the provider has answered. */
export const HANDOVER_LIFETIME_MS = 2 * 60 * 1000

/** What a trip is for. The public start makes only `sign-in`; the other two are started from a live session. */
export type FlowMode = 'sign-in' | 'prove' | 'link'

/** 32 random bytes, base64url without padding: the shape of a state, a nonce, a PKCE verifier and a hand-over code. */
export const RANDOM_TOKEN = /^[A-Za-z0-9_-]{43}$/

export function randomToken(): string {
  return base64urlEncode(crypto.getRandomValues(new Uint8Array(32)))
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/** What the table stores in place of a state or hand-over code. */
export async function hashOf(token: string): Promise<string> {
  return [...(await sha256(token))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The PKCE challenge of a verifier (`S256`). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64urlEncode(await sha256(verifier))
}

export interface NewFlow {
  provider: SignInProvider
  surface: Surface
  /** SHA-256 of the page's own verifier, which the page alone holds. */
  challenge: string
  /** The live session that started the trip, and what for; left out by a sign-in, which has none. */
  from?: { mode: Exclude<FlowMode, 'sign-in'>; userId: number; sessionHash: string }
}

/** What the start sends the person to the provider with. The state is never stored as it is. */
export interface StartedFlow {
  state: string
  nonce: string
  /** Google's PKCE verifier; null for Apple, which has none. */
  pkceVerifier: string | null
  /**
   * The statement that stores the row, for the start's batch: it inserts only when the statement just before it in the
   * batch changed a row (the counter that lets the start in, `admitAndRun`), and returns the row's key when it did.
   */
  insert: D1PreparedStatement
}

export async function newFlow(
  db: D1Database,
  flow: NewFlow,
  now: Date,
): Promise<StartedFlow> {
  const state = randomToken()
  const nonce = randomToken()
  const pkceVerifier = flow.provider === 'google' ? randomToken() : null
  const mode: FlowMode = flow.from?.mode ?? 'sign-in'
  const insert = db
    .prepare(
      `INSERT INTO sign_in_flows (state_hash, mode, provider, surface, phase, nonce, pkce_verifier, challenge, user_id,
                                  session_hash, created_at, expires_at)
       SELECT ?, ?, ?, ?, 'started', ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
       RETURNING state_hash`,
    )
    .bind(
      await hashOf(state),
      mode,
      flow.provider,
      flow.surface,
      nonce,
      pkceVerifier,
      flow.challenge,
      flow.from?.userId ?? null,
      flow.from?.sessionHash ?? null,
      now.toISOString(),
      new Date(now.getTime() + FLOW_LIFETIME_MS).toISOString(),
    )
  return { state, nonce, pkceVerifier, insert }
}

/**
 * Deletes trips past their time, finished or not: all of them, or at most `maxRows`. Run by a start, at most once a
 * minute, and by the daily clean-up, so that a trip nobody finished does not wait for somebody to start another.
 */
export function deleteExpiredFlows(
  db: D1Database,
  now: Date,
  maxRows = -1,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM sign_in_flows
       WHERE state_hash IN (SELECT state_hash FROM sign_in_flows WHERE expires_at <= ? LIMIT ?)`,
    )
    .bind(now.toISOString(), maxRows)
}

export interface ClaimedFlow {
  stateHash: string
  mode: string
  surface: string
  nonce: string
  pkceVerifier: string | null
  /** Whose live session started the trip; null for a sign-in. */
  userId: number | null
}

interface ClaimedRow {
  mode: string
  surface: string
  nonce: string
  pkce_verifier: string | null
  user_id: number | null
}

/**
 * Takes the trip `state` names for this provider's callback, in one statement: only a row that was started, for this
 * provider, and has not run out changes, so a state that is unknown, used, late or for the other provider claims
 * nothing and writes nothing.
 */
export async function claimFlow(
  db: D1Database,
  provider: SignInProvider,
  state: string,
  now: Date,
): Promise<ClaimedFlow | null> {
  const stateHash = await hashOf(state)
  const row = await db
    .prepare(
      `UPDATE sign_in_flows SET phase = 'returning'
       WHERE state_hash = ? AND provider = ? AND phase = 'started' AND expires_at > ?
       RETURNING mode, surface, nonce, pkce_verifier, user_id`,
    )
    .bind(stateHash, provider, now.toISOString())
    .first<ClaimedRow>()
  if (!row) return null
  return {
    stateHash,
    mode: row.mode,
    surface: row.surface,
    nonce: row.nonce,
    pkceVerifier: row.pkce_verifier,
    userId: row.user_id,
  }
}

/** Ends a claimed trip that did not reach a person. */
export async function dropFlow(
  db: D1Database,
  stateHash: string,
): Promise<void> {
  await db.prepare('DELETE FROM sign_in_flows WHERE state_hash = ?').bind(stateHash).run()
}

/**
 * Marks a claimed trip as returned, with the person a sign-in found or the sign-in another trip proved, and returns the
 * hand-over code the page will finish with and its verifier. Only the code's hash is stored, and the row now lives two
 * minutes. The PKCE verifier has been spent.
 */
export async function completeFlow(
  db: D1Database,
  stateHash: string,
  came: { userId: number } | { provedSubject: string },
  now: Date,
): Promise<string> {
  const userId = 'userId' in came ? came.userId : null
  const provedSubject = 'provedSubject' in came ? came.provedSubject : null
  const handover = randomToken()
  const completed = await db
    .prepare(
      `UPDATE sign_in_flows
       SET phase = 'returned', resolved_user_id = ?, proved_subject = ?, handover_hash = ?, pkce_verifier = NULL,
           expires_at = ?
       WHERE state_hash = ? AND phase = 'returning'
       RETURNING state_hash`,
    )
    .bind(
      userId,
      provedSubject,
      await hashOf(handover),
      new Date(now.getTime() + HANDOVER_LIFETIME_MS).toISOString(),
      stateHash,
    )
    .first()
  if (completed === null) throw new Error('sign-in: the claimed flow was gone before it could be completed')
  return handover
}

/** What a redeemed hand-over carried. Nothing here is a secret: the challenge is a hash of the page's verifier. */
export interface HandedOver {
  mode: string
  provider: string
  surface: string
  challenge: string
  /** The person a sign-in found; null for a trip that was started from a live session. */
  userId: number | null
  /** The live session that started the trip; null for a sign-in. */
  sessionHash: string | null
  /** The sign-in such a trip proved, by the provider's own id; null for a sign-in. */
  provedSubject: string | null
  expiresAt: string
}

interface HandedOverRow {
  mode: string
  provider: string
  surface: string
  challenge: string
  resolved_user_id: number | null
  session_hash: string | null
  proved_subject: string | null
  expires_at: string
}

/**
 * Takes the trip a hand-over code names, deleting it in the statement that reads it: whatever the caller then finds
 * wrong (late, a wrong verifier, another mode), the code has been spent and cannot be tried again. A code the server
 * never issued finds nothing, so it costs one statement and writes nothing.
 */
export async function takeHandover(
  db: D1Database,
  handover: string,
): Promise<HandedOver | null> {
  const row = await db
    .prepare(
      `DELETE FROM sign_in_flows WHERE handover_hash = ? AND phase = 'returned'
       RETURNING mode, provider, surface, challenge, resolved_user_id, session_hash, proved_subject, expires_at`,
    )
    .bind(await hashOf(handover))
    .first<HandedOverRow>()
  if (!row) return null
  return {
    mode: row.mode,
    provider: row.provider,
    surface: row.surface,
    challenge: row.challenge,
    userId: row.resolved_user_id,
    sessionHash: row.session_hash,
    provedSubject: row.proved_subject,
    expiresAt: row.expires_at,
  }
}
