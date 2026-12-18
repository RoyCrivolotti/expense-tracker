import { isAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { SignInWantedError, send, toApiError } from '#src/data/apiClient.ts'
import { OWNER_KEYS, ownerKey } from '../hooks/accountOwner'

/**
 * What became of a sign-out: the server `ended` the session; it `failed` and nothing has changed; or the session was
 * `over` by itself, or is someone else's by now, and whoever checks access has to ask whose it is.
 */
export type SignOutOutcome = 'ended' | 'failed' | 'over'

/** The id of this device's push subscription, which the server then forgets with the session (`usePushDevice`). */
function pushDevice(account: string): string | null {
  try {
    return localStorage.getItem(ownerKey(OWNER_KEYS.pushDevice, account))
  } catch {
    return null
  }
}

async function post(
  path: string,
  body: object,
): Promise<SignOutOutcome> {
  const waiting = new AbortController()
  const ask = async (): Promise<SignOutOutcome> => {
    // The headers are the answer: they take the cookie with them, whether or not the body comes.
    const res = await send(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: waiting.signal,
    })
    if (res.ok) return 'ended'
    throw await toApiError(res)
  }
  const outcome = await within(
    ask().catch((error: unknown) => (error instanceof SignInWantedError ? 'over' : 'failed')),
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
  const outcome = await post('/api/auth/sign-out', device === null ? {} : { pushDevice: device })
  if (!isAccountHere(account)) return 'over'
  return outcome === 'over' ? 'ended' : outcome
}

/** Ends every session of `account`, on every device. One that had run out here could end none of the others. */
export async function signOutEverywhere(account: string): Promise<SignOutOutcome> {
  if (!isAccountHere(account)) return 'over'
  const outcome = await post('/api/auth/sign-out-everywhere', {})
  return isAccountHere(account) ? outcome : 'over'
}
