import { loadPart } from '#src/boot/loadPart.ts'
import { accountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { recoverPage } from '../hooks/recoverPage'
import type { SignInOutcome } from './signInFlow'

/** What the server sends a person back to after the provider's page: a hand-over, or why there is none. */
const RETURNS = ['#signed-in=', '#sign-in-error=']

/** Where trips to a provider are kept (`signInTrips.ts`), read here only to know whether one may be left over. */
const TRIPS_KEY = 'keel:sign-in-trips'

/** For a screen reader, while the app finishes a sign-in under the Keel mark. */
export const SIGNING_IN = 'Signing you in'

/** What the code that finishes a sign-in left to say, or that it did not load, and then the sign-in is not finished. */
export type Arrival = SignInOutcome | typeof NOT_LOADED
export const NOT_LOADED = 'not-loaded'

let arrived: Promise<Arrival> | null = null

/**
 * Takes a sign-in's return off the address before anything else runs, so the hand-over is in neither the address bar
 * nor the history, and nothing the app sends or logs can carry it. Then finishes the trip in a chunk of its own, which
 * a start with no return never loads. Left-over trips are swept the same way, only when there is one.
 */
export function takeSignInArrival(
  where: Pick<Location, 'hash' | 'origin' | 'pathname' | 'search'> = window.location,
  history: Pick<History, 'replaceState' | 'state'> = window.history,
): void {
  const unfinished = takeUnfinished()
  // Read once: it is gone from a live address a line further down.
  const { hash } = where
  const inAddress = RETURNS.some((start) => hash.startsWith(start))
  // With the origin: a path that starts with two slashes would name another site, which the browser refuses here.
  if (inAddress) history.replaceState(history.state, '', `${where.origin}${where.pathname}${where.search}`)
  const fragment = inAddress ? hash.slice(1) : unfinished
  if (fragment !== null) arrived = finish(fragment)
  else if (hasLeftOverTrip())
    void loadPart(() => import('./signInFlow')).then(
      (flow) => flow.sweepTrips(),
      () => undefined,
    )
}

async function finish(fragment: string): Promise<Arrival> {
  const started = hasLeftOverTrip()
  let failed = false
  // Past the limit the code is not used even if it comes: it would sign someone in after they were told it did not work.
  const flow = await within(
    loadPart(() => import('./signInFlow')).catch(() => {
      failed = true
      return null
    }),
    SIGN_IN_ANSWER_MS,
    null,
  )
  if (flow)
    return flow.finishTrip(fragment).catch((): Arrival => ({ problem: started ? { line: 'unfinished' } : null }))
  // Not a return from a trip this browser started, so there is nothing to finish and nothing to say.
  if (!started) return { problem: null }
  finishOnNextLoad(fragment)
  if (failed) await recoverPage()
  return NOT_LOADED
}

/**
 * A return kept in this tab for the page that is loaded next, which finishes it: one whose code did not load, or one the
 * iPhone app's sign-in sheet brought back to a page that never left. It lies beside the trip's secret for that long, is
 * taken out before anything else runs, and is dropped if somebody else has signed in to this browser since: the sign-in
 * that came later is the one that counts.
 */
const UNFINISHED_KEY = 'keel:sign-in-return'

export function finishOnNextLoad(fragment: string): void {
  try {
    sessionStorage.setItem(UNFINISHED_KEY, JSON.stringify({ fragment, account: accountHere() }))
  } catch {
    /* a browser that keeps nothing has kept no secret either, so there is no trip to finish */
  }
}

function takeUnfinished(): string | null {
  try {
    const kept = sessionStorage.getItem(UNFINISHED_KEY)
    sessionStorage.removeItem(UNFINISHED_KEY)
    const { fragment, account } = JSON.parse(kept ?? '{}') as { fragment?: unknown; account?: unknown }
    return typeof fragment === 'string' && account === accountHere() ? fragment : null
  } catch {
    return null
  }
}

function hasLeftOverTrip(): boolean {
  try {
    return localStorage.getItem(TRIPS_KEY) !== null
  } catch {
    return false
  }
}

/** The return being finished, if this page load came back from a provider and its outcome has not been shown. */
export const signInArrived = (): Promise<Arrival> | null => arrived

/** The outcome is on the screen: a page loaded again later, for another person, does not show it again. */
export function arrivalShown(): void {
  arrived = null
}
