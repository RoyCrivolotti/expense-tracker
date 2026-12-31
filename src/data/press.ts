import { newRequestKey } from '../domain/data/requestKey'
import { askOnce, MaybeSavedError } from './addOnce'

/** What one request to add something has come to: the key it is sent under, and which of its steps were answered. */
class Press {
  readonly key = newRequestKey()
  private readonly answers = new Map<string, unknown>()

  /** One of the things the request asks for. An answered one is not asked again when the request is sent again. */
  async step<T>(
    name: string,
    send: (key: string) => Promise<T>,
  ): Promise<T> {
    if (this.answers.has(name)) return this.answers.get(name) as T
    const answer = await askOnce(this.key, () => send(this.key))
    this.answers.set(name, answer)
    return answer
  }
}

const presses = new WeakMap<object, Press>()

/**
 * Runs what a press of a button that adds something asks for. The key belongs to `request`, the very object, until it is
 * known how it ended: the same object again is the same request sent again, and a form changed since makes another. So no
 * second, different request goes out under a key that has been sent, and what may be saved is only ever asked for again
 * as it was. Whoever gets a `MaybeSavedError` keeps the object, and sends nothing else in its place.
 */
export async function pressed<T>(
  request: object,
  run: (press: Press) => Promise<T>,
): Promise<T> {
  const press = presses.get(request) ?? new Press()
  presses.set(request, press)
  try {
    const done = await run(press)
    presses.delete(request)
    return done
  } catch (error) {
    if (!(error instanceof MaybeSavedError)) presses.delete(request)
    throw error
  }
}
