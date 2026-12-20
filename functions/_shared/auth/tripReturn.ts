/**
 * Where a callback sends the person, always a 303 to a constant address on the request's own host: `/#signed-in=<code>`,
 * or `/#sign-in-error=<why>`, for the page to finish, and for a trip the iPhone app started the address it waits for
 * (`iosApp.ts`), with the same in its query. Nothing in the request chooses where the person goes. A fragment never
 * reaches a server or a log.
 */
import { iosReturnAddress } from './iosApp'
import type { ClaimedFlow } from './signInFlows'

/** What the page is told went wrong. */
export type SignInError = 'cancelled' | 'failed' | 'unavailable' | 'different-account' | 'needs-help' | 'not-first'

function sentTo(address: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: address, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

/** Back to the page with what went wrong, for an answer that names no trip, so that where it started is not known. */
export function signInFailed(why: SignInError): Response {
  return sentTo(`/#sign-in-error=${why}`)
}

/** What a trip came back with. */
type Came = { handover: string } | { error: SignInError }

/** A claimed trip, with the way back to where it was started. */
export interface Trip extends ClaimedFlow {
  goBack: (came: Came) => Response
}

/** Which of the two ways back it is comes from the trip's row, never from this request. */
export function tripOf(
  request: Request,
  flow: ClaimedFlow,
): Trip {
  const inPage = (came: Came) => ('handover' in came ? `signed-in=${came.handover}` : `sign-in-error=${came.error}`)
  return {
    ...flow,
    goBack: (came) => sentTo(flow.surface === 'ios' ? iosReturnAddress(request, came) : `/#${inPage(came)}`),
  }
}
