import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNDO_MS, usePendingAction, type PendingAction } from './usePendingAction'

const log: string[] = []
/** The answer to each send, by the action's name, for a test to give when it wants. */
const answer = new Map<string, () => void>()

beforeEach(() => {
  vi.useFakeTimers()
  log.length = 0
  answer.clear()
})
afterEach(() => vi.useRealTimers())

/** An action that writes down what happens to it. Its send is answered at once, unless `waits`. */
const action = (
  name: string,
  over: Partial<PendingAction> = {},
  waits = false,
): PendingAction => ({
  commit: () => {
    log.push(`send ${name}`)
    return waits ? new Promise<void>((resolve) => answer.set(name, resolve)) : Promise.resolve()
  },
  undo: () => void log.push(`undo ${name}`),
  ...over,
})
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const start = () => renderHook(() => usePendingAction())
const hidden = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
}
const closed = () => act(() => void window.dispatchEvent(new Event('pagehide')))

describe('usePendingAction', () => {
  it('holds an action for ten seconds, then sends it once', async () => {
    const { result } = start()
    result.current.hold(action('a'))

    await tick(9_999)
    expect(log).toEqual([])
    await tick(1)
    expect(log).toEqual(['send a'])
    await tick(UNDO_MS * 3)
    expect(log).toEqual(['send a'])
  })

  it('gives two actions their own time each', async () => {
    const { result } = start()
    result.current.hold(action('a'))
    await tick(4_000)
    result.current.hold(action('b'))

    await tick(6_000)
    expect(log).toEqual(['send a'])
    await tick(3_999)
    expect(log).toEqual(['send a'])
    await tick(1)
    expect(log).toEqual(['send a', 'send b'])
  })

  it('sends the oldest at once when a third comes, and the other two keep their time', async () => {
    const { result } = start()
    result.current.hold(action('a'))
    await tick(1_000)
    result.current.hold(action('b'))
    await tick(1_000)
    result.current.hold(action('c'))
    await tick(0)
    expect(log).toEqual(['send a'])

    await tick(9_000)
    expect(log).toEqual(['send a', 'send b'])
    await tick(1_000)
    expect(log).toEqual(['send a', 'send b', 'send c'])
  })

  it.each([
    ['the older', 'a', ['undo a', 'send b']],
    ['the newer', 'b', ['undo b', 'send a']],
  ])('undoes %s of two alone when they are not about the same thing', async (_which, name, wanted) => {
    const { result } = start()
    const held = { a: action('a', { touches: ['1', '2'] }), b: action('b', { touches: ['3'] }) }
    result.current.hold(held.a)
    result.current.hold(held.b)

    expect(result.current.undo(held[name as 'a' | 'b'])).toBe(true)
    await tick(UNDO_MS * 2)

    expect(log).toEqual(wanted)
  })

  it.each([
    ['the older takes the newer with it, newest first', 'a', ['undo b', 'undo a']],
    ['the newer leaves the older', 'b', ['undo b', 'send a']],
  ])('undoing one of two about the same thing: %s', async (_what, name, wanted) => {
    const { result } = start()
    const held = { a: action('a', { touches: ['1', '2'] }), b: action('b', { touches: ['2', '3'] }) }
    result.current.hold(held.a)
    result.current.hold(held.b)

    result.current.undo(held[name as 'a' | 'b'])
    await tick(UNDO_MS * 2)

    expect(log).toEqual(wanted)
  })

  it('has nothing to undo once an action is sent or was undone', async () => {
    const { result } = start()
    const [a, b] = [action('a'), action('b')]
    result.current.hold(a)
    await tick(UNDO_MS)
    expect(result.current.undo(a)).toBe(false)

    result.current.hold(b)
    result.current.undo(b)
    expect(result.current.undo(b)).toBe(false)
    expect(log).toEqual(['send a', 'undo b'])
  })

  it('says an action is over once, as it is undone, pushed out or sent by its time', async () => {
    const { result } = start()
    const over = (name: string) => ({ over: () => void log.push(`over ${name}`) })
    const b = action('b', over('b'))
    result.current.hold(action('a', over('a')))
    result.current.hold(b)
    result.current.hold(action('c', over('c')))
    result.current.undo(b)
    await tick(UNDO_MS)

    expect(log).toEqual(['over a', 'send a', 'over b', 'undo b', 'over c', 'send c'])
  })

  it('sends the next only once the one before was answered, whether it worked or not', async () => {
    const { result } = start()
    result.current.hold(action('a', {}, true))
    result.current.hold(action('b', { commit: () => (log.push('send b'), Promise.reject(new Error('no'))) }))
    result.current.hold(action('c'))
    void result.current.flush()
    await tick(5_000)
    expect(log).toEqual(['send a'])

    answer.get('a')!()
    await tick(0)
    expect(log).toEqual(['send a', 'send b', 'send c'])
  })

  it('sends both without their wait when the app goes out of sight, the second once the first was answered', async () => {
    const { result } = start()
    result.current.hold(action('a', {}, true))
    result.current.hold(action('b'))

    hidden()
    await tick(UNDO_MS * 2)
    expect(log).toEqual(['send a'])
    answer.get('a')!()
    await tick(0)
    expect(log).toEqual(['send a', 'send b'])
  })

  it('starts both at once, oldest first, when the page closes, and sends neither again', async () => {
    const { result } = start()
    result.current.hold(action('a', { inTurn: 'add:340', touches: ['1'] }, true))
    result.current.hold(action('b', { inTurn: 'add:350', touches: ['1'] }, true))

    closed()
    expect(log).toEqual(['send a', 'send b'])
    closed()
    await tick(UNDO_MS * 2)
    expect(log).toEqual(['send a', 'send b'])
  })

  it('starts what was still waiting its turn when a hidden page closes', () => {
    const { result } = start()
    result.current.hold(action('a', {}, true))
    result.current.hold(action('b', {}, true))
    hidden()
    expect(log).toEqual(['send a'])

    closed()
    expect(log).toEqual(['send a', 'send b'])
  })

  it('never sends two that go in turn side by side, even as the page closes', async () => {
    const { result } = start()
    result.current.hold(action('a', { inTurn: 'add:340' }, true))
    result.current.hold(action('b', { inTurn: 'add:340' }))

    closed()
    expect(log).toEqual(['send a'])
    answer.get('a')!()
    await tick(0)
    expect(log).toEqual(['send a', 'send b'])
  })

  it('gives an action held again after its Undo the whole time again', async () => {
    const { result } = start()
    const a = action('a')
    result.current.hold(a)
    await tick(4_000)
    result.current.undo(a)
    result.current.hold(a)

    await tick(UNDO_MS - 1)
    expect(log).toEqual(['undo a'])
    await tick(1)
    expect(log).toEqual(['undo a', 'send a'])
  })

  it('sends both, the older first, when the timer of the newer fires before its own', async () => {
    const timers: (() => void)[] = []
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => timers.push(run)) as never)
    const { result } = start()
    result.current.hold(action('a'))
    result.current.hold(action('b'))
    // Only the two timers of the hold: React sets its own.
    const [, newer] = timers.slice(-2)
    vi.mocked(globalThis.setTimeout).mockRestore()

    newer!()
    await tick(0)
    expect(log).toEqual(['send a', 'send b'])
  })

  it('ignores the app coming back into sight', async () => {
    const { result } = start()
    result.current.hold(action('a'))
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await tick(0)

    expect(log).toEqual([])
  })

  it('sends both when the screen unmounts', () => {
    const { result, unmount } = start()
    result.current.hold(action('a'))
    result.current.hold(action('b'))
    unmount()

    expect(log).toEqual(['send a', 'send b'])
  })

  it('flush resolves once the last send has been answered, and at once with nothing to send', async () => {
    const { result } = start()
    await result.current.flush()
    result.current.hold(action('a', {}, true))
    result.current.hold(action('b', {}, true))
    const done = vi.fn()
    void result.current.flush().then(done)
    await tick(0)
    answer.get('a')!()
    await tick(0)
    expect(done).not.toHaveBeenCalled()
    answer.get('b')!()
    await tick(0)
    expect(done).toHaveBeenCalledOnce()
  })

  it('flush with nothing held does nothing', () => {
    const { result } = start()

    expect(() => void result.current.flush()).not.toThrow()
  })
})
