import type { SignInOutcome } from './signInFlow'

/** What the server sends a person back to after the provider's page: a hand-over, or why there is none. */
const RETURNS = ['#signed-in=', '#sign-in-error=']

/** Where trips to a provider are kept (`signInTrips.ts`), read here only to know whether one may be left over. */
const TRIPS_KEY = 'keel:sign-in-trips'

/** For a screen reader, while the app finishes a sign-in under the Keel mark. */
export const SIGNING_IN = 'Signing you in'

let arrived: Promise<SignInOutcome> | null = null

/**
 * Takes a sign-in's return off the address before anything else runs, so the hand-over is in neither the address bar
 * nor the history, and nothing the app sends or logs can carry it. Then finishes the trip in a chunk of its own, which
 * a start with no return never loads. Left-over trips are swept the same way, only when there is one.
 */
export function takeSignInArrival(
  where: Pick<Location, 'hash' | 'origin' | 'pathname' | 'search'> = window.location,
  history: Pick<History, 'replaceState' | 'state'> = window.history,
): void {
  const fragment = where.hash
  if (RETURNS.some((start) => fragment.startsWith(start))) {
    // With the origin: a path that starts with two slashes would name another site, which the browser refuses here.
    history.replaceState(history.state, '', `${where.origin}${where.pathname}${where.search}`)
    const started = hasLeftOverTrip()
    // An import that fails ends the wait. In the built app a chunk that does not load is answered with nothing instead, once
    // `reloadOnChunkError` has handled it, and then the wait does not end in this page.
    arrived = import('./signInFlow')
      .then((flow) => flow.finishTrip(fragment.slice(1)))
      .catch(() => ({ problem: started ? { line: 'unfinished' } : null }))
    return
  }
  if (hasLeftOverTrip())
    void import('./signInFlow').then(
      (flow) => flow.sweepTrips(),
      () => undefined,
    )
}

function hasLeftOverTrip(): boolean {
  try {
    return localStorage.getItem(TRIPS_KEY) !== null
  } catch {
    return false
  }
}

/** The return being finished, if this page load came back from a provider and its outcome has not been shown. */
export const signInArrived = (): Promise<SignInOutcome> | null => arrived

/** The outcome is on the screen: a page loaded again later, for another person, does not show it again. */
export function arrivalShown(): void {
  arrived = null
}
