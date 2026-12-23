/**
 * The one place that says who is asking. The hostname the request was routed by chooses the check before any
 * credential is looked at: on a host in `SESSION_HOSTS` the app's own session cookie, and the Access headers are never
 * read; anywhere else Cloudflare Access as before, and the cookie is never read. A request cannot pick its own check by
 * what it sends.
 */
import { hasStartedLedger, ownerOf } from '#src/domain/users.ts'
import type { Env } from '../env'
import { HttpError } from '../http'
import { resolveVerifiedEmail } from '../access/accessIdentity'
import { isSessionHost } from './sessionHosts'
import { readSessionToken } from './sessionCookie'
import { isReviewSession, reviewSessionProvider } from './reviewSignIn'
import { endSession, readSession, type EndedWhy, type SessionIdleDays } from './sessions'

export interface Identity {
  /** The key every data table and receipt prefix uses: an address for a carried-over ledger, `u<id>` for anyone else. */
  owner: string
  /** The person's row in `users`. Null on the Access path, which reads no row. */
  userId: number | null
  /** The row of the live session the request came in on, for what belongs to the session. Null on the Access path. */
  sessionHash: string | null
  /** How many days that session may go unused. Null on the Access path. */
  idleDays: SessionIdleDays | null
  /** An address to show and to write to, never a key. Null if the provider gave none. */
  email: string | null
  via: 'access' | 'session'
  /** Whether the person has a ledger. Always on the Access path, where being let in is all it takes. */
  started: boolean
}

/**
 * Whose live session the request came in on. Only a route that exists on a session host asks, and the middleware let a
 * live session in there, so there always is one; without it the route does not exist.
 */
export function sessionCaller(identity: Identity | undefined): { userId: number; sessionHash: string } {
  if (identity === undefined || identity.userId === null || identity.sessionHash === null) {
    throw new HttpError(404, 'Not found')
  }
  return { userId: identity.userId, sessionHash: identity.sessionHash }
}

/** Whether the request is from a session on a computer, which someone else may use next (`IDLE_RULES`). */
export const isOnComputer = (identity: Pick<Identity, 'idleDays'>): boolean => identity.idleDays === 7

/** Which check applies to `request`, from its hostname alone. */
export function checkFor(
  request: Request,
  env: Pick<Env, 'SESSION_HOSTS'>,
): Identity['via'] {
  return isSessionHost(env, new URL(request.url).hostname) ? 'session' : 'access'
}

export async function resolveIdentity(
  request: Request,
  env: Env,
): Promise<Identity> {
  return checkFor(request, env) === 'session' ? identityFromSession(request, env) : identityFromAccess(request, env)
}

async function identityFromAccess(
  request: Request,
  env: Env,
): Promise<Identity> {
  const email = await resolveVerifiedEmail(request, env)
  return { owner: email, userId: null, sessionHash: null, idleDays: null, email, via: 'access', started: true }
}

/** A session that ran out, or was never known: the page keeps its saved copy read-only and offers to sign in again. */
const RAN_OUT = { 'WWW-Authenticate': 'Keel-Session' }
/**
 * A session ended on purpose, or whose person is gone: the page drops everything it kept. The body's `code` is the one
 * word of why, when one was recorded, for the line the sign-in screen shows; it names nobody.
 */
const ENDED = { 'WWW-Authenticate': 'Keel-Session-Ended' }

export const signedOut = (why: EndedWhy | null) => new HttpError(401, 'Signed out', ENDED, why ?? undefined)

/**
 * Whether a request stands for somebody using the app, as far as it can be told: the page asks who is signed in when it
 * is opened and about once an hour while it is used, and adds `unattended` when it asks with nobody there. Any other
 * request may be one the page makes by itself. It decides only how long a computer's session lasts (`readSession`).
 */
function isUse(request: Request): boolean {
  const { pathname, searchParams } = new URL(request.url)
  return pathname === '/api/access/status' && !searchParams.has('unattended')
}

async function identityFromSession(
  request: Request,
  env: Env,
): Promise<Identity> {
  // No cookie, or one that is not a token's shape, is refused before the database is asked anything.
  const token = readSessionToken(request)
  if (token === null) throw new HttpError(401, 'Not signed in', RAN_OUT)
  const session = await readSession(env.DB, token, new Date(), isUse(request))
  if (session.kind === 'unknown') throw new HttpError(401, 'Not signed in', RAN_OUT)
  if (session.kind === 'ended') throw signedOut(session.why)
  // Apple's reviewer is let in only under the code the session was made with: clearing it, or setting another for the
  // next review, ends the session here, for good.
  if (isReviewSession(session.provider) && session.provider !== (await reviewSessionProvider(env))) {
    await endSession(env.DB, session.tokenHash, 'signed-out').run()
    throw signedOut('signed-out')
  }
  return {
    owner: ownerOf(session.user),
    userId: session.user.id,
    sessionHash: session.tokenHash,
    idleDays: session.idleDays,
    email: session.user.email,
    via: 'session',
    started: hasStartedLedger(session.user),
  }
}
