import { ApiError, keyInDoubt, noteKeyInDoubt, wasRefused } from './apiClient'

/** Every sending of a request got no answer, or one that does not say, so what it asked for may be saved. */
export class MaybeSavedError extends Error {
  constructor(cause: unknown) {
    super('No answer from Keel, so this may already be saved.', { cause })
    this.name = 'MaybeSavedError'
  }
}

/** How long after a sending that got no answer the next one goes. */
const WAITS_MS = [1_000, 3_000]

/** Refusals that come before the server has looked the key up, so they say nothing of an earlier sending. */
const SAY_NOTHING = [401, 402, 403, 429]
const saysNothing = (error: unknown) => !(error instanceof ApiError) || SAY_NOTHING.includes(error.status)

/**
 * One sending of what `key` stands for. A refusal is passed on as it is, unless an earlier sending under the key, in this
 * press or one before it, got no answer and the refusal does not tell what became of that one.
 */
export async function askOnce<T>(
  key: string,
  send: () => Promise<T>,
): Promise<T> {
  try {
    const answer = await send()
    noteKeyInDoubt(key, false)
    return answer
  } catch (error) {
    const doubt = !wasRefused(error) || (keyInDoubt(key) && saysNothing(error))
    noteKeyInDoubt(key, doubt)
    if (!doubt || error instanceof MaybeSavedError) throw error
    throw new MaybeSavedError(error)
  }
}

/**
 * Sends a request that carries `key` until something answers it, three times at most: the server saves it once however
 * often it comes.
 */
export async function untilAnswered<T>(
  key: string,
  send: () => Promise<T>,
): Promise<T> {
  for (let sent = 0; ; sent += 1) {
    try {
      return await askOnce(key, send)
    } catch (error) {
      const wait = WAITS_MS[sent]
      if (wait === undefined || !(error instanceof MaybeSavedError) || wasRefused(error.cause)) throw error
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}
