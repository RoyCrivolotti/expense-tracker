/**
 * A person who has signed in and not started a ledger yet has nothing of their own, and nothing may come to be under
 * their key until they have said yes to a new ledger on the screen that asks: someone who pressed the other sign-in by
 * mistake leaves without a trace in any ledger. So a session host closes every route to them but the ones that screen
 * uses, and the ones that delete the account, which anybody may. A route added later is closed to them until it is
 * named here, exact method and path.
 */
import { HttpError, json } from '../http'
import type { Identity } from './resolveIdentity'

export const START_PATH = '/api/auth/welcome'

const OPEN_BEFORE_STARTING: readonly { method: string; path: string }[] = [
  { method: 'GET', path: '/api/access/status' },
  { method: 'POST', path: START_PATH },
  { method: 'POST', path: '/api/auth/sign-out' },
  // Deleting the account, and the fresh proof of who they are that it needs. The start of that trip may also add a
  // sign-in, which the route refuses until the ledger is started (`refuseToAddSignIn`).
  { method: 'GET', path: '/api/account' },
  { method: 'DELETE', path: '/api/account' },
  { method: 'POST', path: '/api/account/sign-ins/start' },
  { method: 'POST', path: '/api/account/sign-ins/finish' },
]

const NOT_STARTED = { message: 'No ledger has been started yet', code: 'ledger_not_started' } as const

/**
 * Null when the request may go on. Asked before entitlement, so being free opens nothing. A 409, because the page drops
 * what it kept on a 401 or 403 and turns read-only on a 402, and this is neither.
 */
export function refuseUntilStarted(
  { started }: Pick<Identity, 'started'>,
  method: string,
  path: string,
): Response | null {
  if (started || OPEN_BEFORE_STARTING.some((open) => open.method === method && open.path === path)) return null
  return json({ error: NOT_STARTED.message, code: NOT_STARTED.code }, 409)
}

/** Adding a sign-in gives an empty account one more way in, so it waits for the ledger, as everything else does. */
export function refuseToAddSignIn(identity: Pick<Identity, 'started'> | undefined): void {
  if (identity?.started !== true) throw new HttpError(409, NOT_STARTED.message, {}, NOT_STARTED.code)
}
