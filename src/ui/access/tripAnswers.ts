/** What the server answers on a trip to a provider, as `signInFlow.ts` and `proofFinish.ts` read it. */
import type { Trip } from './signInTrips'
import type { SignInProblem } from './signInWords'

/** What the server's word on a return that carries no hand-over means for the person. */
export function returnedWithout(
  why: string,
  trip: Trip,
): SignInProblem {
  if (why === 'cancelled') return { line: 'cancelled' }
  if (why === 'unavailable') return { line: 'provider-down', provider: trip.provider }
  if (why === 'different-account' || why === 'needs-help') return { line: why }
  return { line: trip.verifier === '' ? 'too-long' : 'failed' }
}

/** The shape of a hand-over: random base64url, never anything that would need decoding. */
export const HANDOVER = /^[A-Za-z0-9_-]{1,128}$/
