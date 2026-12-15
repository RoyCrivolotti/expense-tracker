/**
 * The provider's answer to a sign-in, from either callback: Google's redirect or Apple's form post. In order, the trip is
 * claimed by its state (once: a second arrival finds nothing), the code is exchanged at the provider's token endpoint,
 * server to server, the ID token that comes back is checked (`providers/`), and the person is found or created
 * (`findUser.ts`). The page is then sent back to the app with a hand-over code it can redeem only with the verifier it
 * kept, so a code copied out of the address is no use to anyone else.
 *
 * A trip started from a live session, to confirm it is the person or to add a sign-in, finds, claims and creates nobody:
 * the sign-in that was proven is written on the trip's row and decided about at the signed-in finish. What a trip is for
 * is read from its row, never from this request.
 *
 * Every answer is a 303 to a constant address on the request's own host: `/#signed-in=<code>`, or
 * `/#sign-in-error=<why>`. Nothing in the request chooses where the person goes, and a fragment never reaches a server
 * or a log. The log carries the provider, what happened and the person's number, never a code, state, token or address.
 */
import type { Env } from '../env'
import { HttpError } from '../http'
import { findOrCreateUser, type VouchedSignIn } from './findUser'
import { firstSignIn } from './proof'
import { exchangeAppleCode, exchangeGoogleCode } from './providers/providerCalls'
import { appleSettings, type SignInProvider } from './providers/providerSettings'
import { RANDOM_TOKEN, claimFlow, completeFlow, dropFlow, type ClaimedFlow } from './signInFlows'

/** What the page is told went wrong, in the fragment: it never reaches a server. */
export type SignInError = 'cancelled' | 'failed' | 'unavailable' | 'different-account' | 'needs-help' | 'not-first'

/** The three fields of a provider's answer that are read. Anything else it sends (Apple's `id_token`, `user`) is not. */
export interface ProviderAnswer {
  code: string | null
  state: string | null
  error: string | null
}

/** The provider's word for a person who chose not to sign in. */
const CANCELLED: Record<SignInProvider, string> = { google: 'access_denied', apple: 'user_cancelled_authorize' }

/** Longer than any code either provider issues; anything longer is not one, and is not sent on. */
const MAX_CODE_LENGTH = 2048

/** The callback the provider sends the person back to, on the host the trip started from. */
export function callbackUri(
  request: Request,
  provider: SignInProvider,
): string {
  return `${new URL(request.url).origin}/api/auth/${provider}/callback`
}

function backToApp(fragment: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: `/#${fragment}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

/** Back to the app with what went wrong. */
export function signInFailed(why: SignInError): Response {
  return backToApp(`sign-in-error=${why}`)
}

type Outcome =
  | 'signed-in'
  | 'created'
  | 'claimed'
  | 'unknown-state'
  | 'cancelled'
  | 'refused'
  | 'unavailable'
  | 'needs-help'
  | 'different-account'
  | 'not-first'
  | 'proved'
  | 'link-returned'

function logOutcome(
  provider: SignInProvider,
  outcome: Outcome,
  detail: Record<string, string | number> = {},
): void {
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-callback', provider, outcome, ...detail })
}

/** A sign-in a callback can bring back: never the local test one, which has no provider. */
type FromProvider = VouchedSignIn & { provider: SignInProvider }

async function vouchedSignIn(
  request: Request,
  env: Env,
  provider: SignInProvider,
  flow: ClaimedFlow,
  code: string,
): Promise<FromProvider> {
  const redirectUri = callbackUri(request, provider)
  if (provider === 'google') {
    if (flow.pkceVerifier === null) throw new HttpError(401, 'The sign-in has no PKCE verifier')
    const identity = await exchangeGoogleCode(env, {
      code,
      redirectUri,
      codeVerifier: flow.pkceVerifier,
      nonce: flow.nonce,
    })
    return {
      provider,
      subject: identity.sub,
      email: identity.email,
      emailVerified: identity.emailVerified,
      hostedDomain: identity.hostedDomain,
      emailIsRelay: false,
      appleTeamId: null,
      refreshToken: null,
    }
  }
  const { identity, refreshToken } = await exchangeAppleCode(env, { code, redirectUri, nonce: flow.nonce })
  return {
    provider,
    subject: identity.sub,
    email: identity.email,
    emailVerified: identity.emailVerified,
    hostedDomain: null,
    emailIsRelay: identity.isPrivateEmail,
    appleTeamId: appleSettings(env).teamId,
    refreshToken,
  }
}

/** Why a claimed trip ended without a person, and what the page is told. */
async function failClaimed(
  env: Env,
  provider: SignInProvider,
  flow: ClaimedFlow,
  outcome: Outcome,
  why: SignInError,
  detail: Record<string, string | number> = {},
): Promise<Response> {
  await dropFlow(env.DB, flow.stateHash)
  logOutcome(provider, outcome, detail)
  return signInFailed(why)
}

/**
 * Why a claimed trip goes no further, before any provider is called: the person cancelled or the provider sent an
 * error, the trip is for something no callback does, or there is no code to exchange.
 */
function refusedBeforeExchange(
  provider: SignInProvider,
  flow: ClaimedFlow,
  answer: ProviderAnswer,
): { outcome: Outcome; why: SignInError; check: string } | null {
  if (answer.error !== null) {
    return answer.error === CANCELLED[provider]
      ? { outcome: 'cancelled', why: 'cancelled', check: 'provider-error' }
      : { outcome: 'refused', why: 'failed', check: 'provider-error' }
  }
  // The two started from a live session name its person on the row; a row that does not is not one of them.
  const fromSession = (flow.mode === 'prove' || flow.mode === 'link') && flow.userId !== null
  if (flow.mode !== 'sign-in' && !fromSession) return { outcome: 'refused', why: 'failed', check: 'mode' }
  if (answer.code === null || answer.code === '' || answer.code.length > MAX_CODE_LENGTH) {
    return { outcome: 'refused', why: 'failed', check: 'code' }
  }
  return null
}

/** Finds or creates the person, and sends the page back with the hand-over that becomes their session. */
async function signIn(
  env: Env,
  flow: ClaimedFlow,
  vouched: FromProvider,
  now: Date,
): Promise<Response> {
  const { provider } = vouched
  const found = await findOrCreateUser(env.DB, vouched, now)
  if (found.kind === 'refused') return failClaimed(env, provider, flow, found.why, found.why)
  const handover = await completeFlow(env.DB, flow.stateHash, { userId: found.userId }, now)
  logOutcome(provider, found.kind === 'found' ? 'signed-in' : found.kind, { user: found.userId })
  return backToApp(`signed-in=${handover}`)
}

/** Confirms it is the person: only the sign-in their account was made with does. Nothing but the trip's row is written. */
async function prove(
  env: Env,
  flow: ClaimedFlow,
  userId: number,
  vouched: FromProvider,
  now: Date,
): Promise<Response> {
  const { provider, subject } = vouched
  const first = await firstSignIn(env.DB, userId)
  if (first?.provider !== provider || first.subject !== subject) {
    return failClaimed(env, provider, flow, 'not-first', 'not-first', { user: userId })
  }
  const handover = await completeFlow(env.DB, flow.stateHash, { provedSubject: subject }, now)
  logOutcome(provider, 'proved', { user: userId })
  return backToApp(`signed-in=${handover}`)
}

/** Keeps the proven sign-in's id on the trip's row. Whose it is, and whether it may be added, is for the finish. */
async function keepForLink(
  env: Env,
  flow: ClaimedFlow,
  userId: number,
  vouched: FromProvider,
  now: Date,
): Promise<Response> {
  const handover = await completeFlow(env.DB, flow.stateHash, { provedSubject: vouched.subject }, now)
  logOutcome(vouched.provider, 'link-returned', { user: userId })
  return backToApp(`signed-in=${handover}`)
}

/** Exchanges the code and does with the sign-in it names what the trip was started for. */
async function takeCode(
  request: Request,
  env: Env,
  provider: SignInProvider,
  flow: ClaimedFlow,
  code: string,
  now: Date,
): Promise<Response> {
  try {
    const vouched = await vouchedSignIn(request, env, provider, flow, code)
    if (flow.mode === 'sign-in') return await signIn(env, flow, vouched, now)
    // `refusedBeforeExchange` let no other trip through without its person.
    const userId = flow.userId as number
    if (flow.mode === 'prove') return await prove(env, flow, userId, vouched, now)
    return await keepForLink(env, flow, userId, vouched, now)
  } catch (error) {
    // The error itself is not logged: what a provider or a check refused is logged where it was refused, without
    // anything that was sent or answered.
    const status = error instanceof HttpError ? error.status : 500
    if (status === 500) console.error('sign-in: the callback failed', error instanceof Error ? error.name : 'unknown')
    await dropFlow(env.DB, flow.stateHash).catch(() => undefined)
    logOutcome(provider, status === 503 ? 'unavailable' : 'refused', { status })
    return signInFailed(status === 503 ? 'unavailable' : 'failed')
  }
}

export async function takeProviderAnswer(
  request: Request,
  env: Env,
  provider: SignInProvider,
  answer: ProviderAnswer,
): Promise<Response> {
  const now = new Date()
  // A state that is not even a state's shape is not looked up.
  const flow =
    answer.state !== null && RANDOM_TOKEN.test(answer.state)
      ? await claimFlow(env.DB, provider, answer.state, now)
      : null
  if (flow === null) {
    logOutcome(provider, 'unknown-state')
    return signInFailed('failed')
  }
  const refused = refusedBeforeExchange(provider, flow, answer)
  if (refused !== null) return failClaimed(env, provider, flow, refused.outcome, refused.why, { check: refused.check })
  return takeCode(request, env, provider, flow, answer.code as string, now)
}
