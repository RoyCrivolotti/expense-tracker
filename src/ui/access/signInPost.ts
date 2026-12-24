import { SIGN_IN_ANSWER_MS, within } from '#src/data/answerLimits.ts'
import { send } from '#src/data/apiClient.ts'

/**
 * Posts `body` and hands the answer to `read`, its body included, within `SIGN_IN_ANSWER_MS`. Resolves with `lost` when
 * there is no answer, or none in time: the request is then ended, and nothing that it says later is looked at.
 */
export async function post<T>(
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
