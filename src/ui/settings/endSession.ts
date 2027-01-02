import { isAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { ApiError, SignInWantedError, isOwnSignInWanted, send, toApiError } from '#src/data/apiClient.ts'
import { noteLeaving } from '#src/data/noteLeaving.ts'
import { OWNER_KEYS, ownerKey } from '../hooks/accountOwner'

/**
 * What became of a sign-out: the server `ended` the session; it `failed` and nothing has changed; `nobody` was
 * signed in any more, so that nothing was left to end; or the session is `over` for this page, being someone else's by
 * now, and whoever checks access has to ask whose it is.
 */
export type SignOutOutcome = 'ended' | 'failed' | 'nobody' | 'over'

/** The id of this device's push subscription, which the server then forgets with the session (`usePushDevice`). */
function pushDevice(account: string): string | null {
  try {
    return localStorage.getItem(ownerKey(OWNER_KEYS.pushDevice, account))
  } catch {
    return null
  }
}

async function post(
  account: string,
  path: string,
  body: object,
): Promise<SignOutOutcome> {
  const stayed = await noteLeaving(account, 'signed-out')
  const waiting = new AbortController()
  const ask = async (): Promise<SignOutOutcome> => {
    // The headers are the answer: they take the cookie with them, whether or not the body comes.
    const res = await send(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: waiting.signal,
      // The browser finishes it when the tab is closed on it: the session would live on otherwise.
      keepalive: true,
    })
    if (res.ok) return 'ended'
    throw await toApiError(res)
  }
  const outcome = await within(
    ask().catch((error: unknown) => {
      // Nobody is signed in: whoever it was has left, perhaps from another tab, and the note stays until all has gone.
      if (isOwnSignInWanted(error)) return 'nobody'
      // Refused or not sent. With no answer the server may have ended it all the same, and the note stays.
      if (error instanceof SignInWantedError || error instanceof ApiError) stayed()
      return error instanceof SignInWantedError ? 'over' : 'failed'
    }),
    SIGN_IN_ANSWER_MS,
    'failed',
  )
  waiting.abort()
  return outcome
}

/** Ends the session of `account` in this browser. One that had run out is as good as ended. */
export async function signOut(account: string): Promise<SignOutOutcome> {
  if (!isAccountHere(account)) return 'over'
  const device = pushDevice(account)
  const outcome = await post(account, '/api/auth/sign-out', device === null ? {} : { pushDevice: device })
  if (!isAccountHere(account)) return 'over'
  return outcome === 'over' || outcome === 'nobody' ? 'ended' : outcome
}

/** Ends every session of `account`, on every device. One that had run out here could end none of the others. */
export async function signOutEverywhere(account: string): Promise<SignOutOutcome> {
  if (!isAccountHere(account)) return 'over'
  const outcome = await post(account, '/api/auth/sign-out-everywhere', {})
  return isAccountHere(account) ? outcome : 'over'
}
