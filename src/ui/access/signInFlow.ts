/**
 * A trip to Apple or Google and back, as the page sees it (docs/SIGN-IN-BROWSER.md, "The sign-in screen"). The page
 * makes a secret, sends the server only its hash, and keeps the secret; the server sends the person back with a one-time
 * hand-over, which works only together with that secret. So a hand-over copied out of an address is of no use, and one
 * this page did not ask for is never sent anywhere.
 */
import { noteAccountHere, noteSignInOver, noteSigningIn } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { send } from '#src/data/apiClient.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { noteLastProvider } from '#src/data/lastProvider.ts'
import { noteSignedIn } from '#src/data/unusedDays.ts'
import { appHere, signInThroughApp } from '#src/native/keelChannel.ts'
import { finishOnNextLoad } from './signInArrival'
import { browserStores, dropTrip, keepTrip, takeTrip, type Trip, type TripStores } from './signInTrips'
import { pushDevicesHere } from './pushDevicesHere'
import { surfaceHere, type SurfaceHere } from './surfaceHere'
import type { Provider, SignInProblem } from './signInWords'

export { TRIP_MS, sweepTrips, type TripStores } from './signInTrips'

export interface SignInOutcome {
  problem: SignInProblem | null
}

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** 32 bytes from the platform's random source: never sent, and kept only until the trip ends. */
export function makeVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

/** What the server is given in its place: the SHA-256 of the secret, which the hand-over is checked against. */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/** Where the person is now, a path of this site with its query. */
const here = (): string => `${window.location.pathname}${window.location.search}`

/**
 * Posts `body` and hands the answer to `read`, its body included, within `SIGN_IN_ANSWER_MS`. Resolves with `lost` when
 * there is no answer, or none in time: the request is then ended, and nothing that it says later is looked at.
 */
async function post<T>(
  path: string,
  body: () => Promise<unknown>,
  read: (res: Response) => Promise<T>,
  lost: T,
): Promise<T> {
  const waiting = new AbortController()
  const ask = async (): Promise<T> => {
    const res = await send(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(await body()),
      signal: waiting.signal,
    })
    return read(res)
  }
  const answer = await within(
    ask().catch(() => lost),
    SIGN_IN_ANSWER_MS,
    lost,
  )
  waiting.abort()
  return answer
}

function refusedStart(
  status: number,
  provider: Provider,
): SignInProblem {
  if (status === 429) return { line: 'too-many' }
  if (status === 503) return { line: 'provider-down', provider }
  return { line: 'keel-error' }
}

/** An address of the provider's page, as the server answered it; anything else is not followed. */
function providerAddress(body: unknown): string | null {
  const to = (body as { authorizeUrl?: unknown } | null)?.authorizeUrl
  if (typeof to !== 'string') return null
  try {
    const { protocol } = new URL(to)
    return protocol === 'https:' || protocol === 'http:' ? to : null
  } catch {
    return null
  }
}

/**
 * Starts a trip to `provider` and goes there: in this tab, or in the iPhone app's sign-in sheet over it. Resolves with
 * what went wrong when it cannot, and then the person is still on the screen and nothing is kept of the trip; it does not
 * resolve once the page is on its way.
 */
export async function startSignIn(
  provider: Provider,
  stores: TripStores = browserStores(),
  go: (address: string) => void = (address) => window.location.assign(address),
): Promise<SignInProblem> {
  const app = await appHere()
  if (app === 'unusable') return { line: 'failed' }
  const inApp = app === 'ready'
  const trip: Trip = { verifier: makeVerifier(), provider, startedAt: Date.now(), where: here() }
  keepTrip(trip, stores)
  const started = await askToStart(trip, inApp ? 'ios' : surfaceHere())
  const answer = inApp && typeof started === 'string' ? await signInInSheet(started, trip) : started
  if (typeof answer !== 'string') {
    dropTrip(trip, stores)
    return answer
  }
  go(answer)
  return new Promise<never>(() => undefined)
}

/**
 * The trip in the app's sheet. What it brings back is finished as it is in a browser, by the page loaded anew, so that
 * nothing of whoever was here before goes on under the new session: the answer is then the address the person is at.
 */
async function signInInSheet(
  address: string,
  trip: Trip,
): Promise<SignInProblem | string> {
  const came = await signInThroughApp(address)
  if (came.outcome === 'cancelled') return { line: 'cancelled' }
  if (came.outcome === 'refused') return returnedWithout(came.why, trip)
  if (came.outcome === 'failed') return { line: 'failed' }
  finishOnNextLoad(`signed-in=${came.handover}`)
  // With the origin: a path that starts with two slashes would name another site.
  return `${window.location.origin}${trip.where}`
}

/** The provider's address, or what went wrong. */
function askToStart(
  { provider, verifier }: Trip,
  surface: SurfaceHere | 'ios',
): Promise<SignInProblem | string> {
  return post<SignInProblem | string>(
    '/api/auth/start',
    async () => ({ provider, challenge: await challengeOf(verifier), surface }),
    async (res) => {
      if (!res.ok) return refusedStart(res.status, provider)
      return providerAddress(await res.json().catch(() => null)) ?? { line: 'keel-error' }
    },
    { line: 'unreachable' },
  )
}

interface Redeemed {
  /** Whose session the redeem made, `''` when its answer names nobody. */
  account: string
  /** They have not started a ledger yet. */
  isNew: boolean
}

/** Whose session the redeem made, or what went wrong. */
function redeem(
  handover: string,
  verifier: string,
): Promise<SignInProblem | Redeemed> {
  return post<SignInProblem | Redeemed>(
    '/api/auth/redeem',
    async () => ({ handover, verifier, pushDevices: await pushDevicesHere() }),
    async (res) => {
      if (!res.ok) return { line: res.status >= 500 ? 'keel-error' : 'failed' }
      const sent = (await res.json().catch(() => null)) as { account?: unknown; isNew?: unknown } | null
      return { account: typeof sent?.account === 'string' ? sent.account : '', isNew: sent?.isNew === true }
    },
    { line: 'unfinished' },
  )
}

/** What the server's word on a return that carries no hand-over means for the person. */
function returnedWithout(
  why: string,
  trip: Trip,
): SignInProblem {
  if (why === 'cancelled') return { line: 'cancelled' }
  if (why === 'unavailable') return { line: 'provider-down', provider: trip.provider }
  if (why === 'different-account' || why === 'needs-help') return { line: why }
  return { line: trip.verifier === '' ? 'too-long' : 'failed' }
}

/** The shape of a hand-over: random base64url, never anything that would need decoding. */
const HANDOVER = /^[A-Za-z0-9_-]{1,128}$/

/** Back where the person was when they pressed the button, without a new entry in the history, however it went. */
function backTo(where: string): void {
  if (!where.startsWith('/') || where.startsWith('//')) return
  window.history.replaceState(window.history.state, '', where)
}

/**
 * Finishes the trip a return (`signed-in=<hand-over>` or `sign-in-error=<why>`) is for. A return this browser started no
 * trip for is ignored, and nothing is sent. A hand-over is redeemed with the trip's secret, once; once it has worked the
 * browser's note of whose session it is changes before anything asks who is signed in, so no tab and no saved copy of
 * the person before goes on under the new session.
 */
export async function finishTrip(
  fragment: string,
  stores: TripStores = browserStores(),
): Promise<SignInOutcome> {
  const trip = takeTrip(stores, Date.now())
  if (trip === null) return { problem: null }
  const [kind, value = ''] = fragment.split('=', 2) as [string, string?]
  backTo(trip.where)
  if (kind !== 'signed-in') return { problem: returnedWithout(value, trip) }
  if (trip.verifier === '') return { problem: { line: 'too-long' } }
  if (!HANDOVER.test(value)) return { problem: { line: 'failed' } }
  noteSigningIn()
  const answer = await redeem(value, trip.verifier)
  if ('line' in answer) {
    // The session may have been made and its answer lost: whose it is cannot be known until the server is asked.
    if (answer.line === 'unfinished') noteAccountHere('')
    noteSignInOver(false)
    return { problem: answer }
  }
  noteAccountHere(answer.account)
  noteSignedIn(answer.account)
  noteSignInOver(true)
  forgetEndedWhy()
  if (!answer.isNew) noteLastProvider(trip.provider, stores.shared)
  return { problem: null }
}
