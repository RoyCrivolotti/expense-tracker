/**
 * The part of the browser's lock manager the app uses, which jsdom has none of: exclusive and shared locks by name,
 * `ifAvailable`, waiting in line, and leaving the line by a signal.
 */
interface Held {
  name: string
  mode: LockMode
}
type Work = (lock: Lock | null) => unknown

export function installFakeLocks(): {
  uninstall: () => void
  holdElsewhere: (name: string) => () => void
} {
  let held: Held[] = []
  let waiting: { wanted: Held; start: () => void }[] = []
  const isFree = ({ name, mode }: Held) =>
    !held.some((lock) => lock.name === name && (lock.mode === 'exclusive' || mode === 'exclusive'))

  const next = () => {
    const ready = waiting.filter((one) => isFree(one.wanted))
    waiting = waiting.filter((one) => !ready.includes(one))
    ready.forEach((one) => one.start())
  }
  const take = (lock: Held) => {
    held.push(lock)
    return () => {
      held = held.filter((one) => one !== lock)
      next()
    }
  }
  const run = async (
    wanted: Held,
    work: Work,
  ) => {
    const letGo = take(wanted)
    try {
      return await work(wanted)
    } finally {
      letGo()
    }
  }

  const request = async (
    name: string,
    { mode = 'exclusive', ifAvailable, signal }: LockOptions,
    work: Work,
  ): Promise<unknown> => {
    const wanted: Held = { name, mode }
    if (isFree(wanted)) return run(wanted, work)
    if (ifAvailable) return work(null)
    await new Promise<void>((resolve, reject) => {
      const one = { wanted, start: resolve }
      waiting.push(one)
      signal?.addEventListener('abort', () => {
        waiting = waiting.filter((other) => other !== one)
        reject(new DOMException('aborted', 'AbortError'))
      })
    })
    return run(wanted, work)
  }
  const query = () => Promise.resolve({ held: [...held], pending: waiting.map((one) => one.wanted) })

  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request, query } })
  return {
    uninstall: () => Reflect.deleteProperty(navigator, 'locks'),
    /** An import in another tab; call what it returns when that tab is done or gone. */
    holdElsewhere: (name) => take({ name, mode: 'exclusive' }),
  }
}
