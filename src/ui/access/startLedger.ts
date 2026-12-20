import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { SignInWantedError, send } from '#src/data/apiClient.ts'

/**
 * What became of starting a ledger. `unreachable` does not say that it was not started: the answer may have been lost, and
 * asking again is harmless. `over`: the session has ended, or is someone else's by now, so whose it is has to be asked.
 */
export type StartOutcome = 'started' | 'unreachable' | 'failed' | 'over'

/**
 * Starts the ledger of whoever is signed in, which accepts the terms. The server writes when, and which version of them. A
 * page whose session is someone else's by now sends nothing (`send`).
 */
export async function startLedger(): Promise<StartOutcome> {
  const waiting = new AbortController()
  const ask = async (): Promise<StartOutcome> => {
    const { ok, status } = await send('/api/auth/welcome', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: '{}',
      signal: waiting.signal,
    })
    if (ok) return 'started'
    return status === 401 ? 'over' : 'failed'
  }
  const outcome = await within(
    ask().catch((error: unknown) => (error instanceof SignInWantedError ? 'over' : 'unreachable')),
    SIGN_IN_ANSWER_MS,
    'unreachable',
  )
  waiting.abort()
  return outcome
}
