import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GOING_MS } from './pageReload'
import { LOOK_MS, startUnderWorker } from './underWorker'

const ACTIVE = { active: { state: 'activated' } }
const ACTIVATING = { active: { state: 'activating' } }
const INSTALLING = { active: null, installing: {} }
const WAITING = { active: null, waiting: {} }

/** What a browser says of its workers: the page's own, and what it finds when asked. */
const container = (
  controller: object | null,
  getRegistration: () => Promise<unknown>,
) => ({ controller, getRegistration }) as unknown as ServiceWorkerContainer

const finds = (registration: unknown) => () => Promise.resolve(registration)

function open(workers: ServiceWorkerContainer | undefined) {
  const start = vi.fn()
  const reload = vi.fn()
  startUnderWorker(workers, start, reload)
  return { start, reload }
}

describe('startUnderWorker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const asked = vi.fn(finds(ACTIVE))
  it.each([
    ['its worker', container({}, asked)],
    ['no service workers in the browser', undefined],
  ])('starts at once, asking nothing, on a page with %s', (_, workers) => {
    const { start, reload } = open(workers)

    expect(start).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    expect(asked).not.toHaveBeenCalled()
  })

  it.each([
    ['there is no worker yet', finds(undefined)],
    ['the worker is being installed, and will take the page', finds(INSTALLING)],
    ['the worker is waiting to become active', finds(WAITING)],
    ['the browser refuses to say', () => Promise.reject(new Error('SecurityError'))],
  ])('starts as soon as it hears that %s', async (_, getRegistration) => {
    const { start, reload } = open(container(null, getRegistration))
    await vi.advanceTimersByTimeAsync(0)

    expect(start).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(LOOK_MS + GOING_MS)
    expect(start).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('starts after a moment in a browser that never answers', async () => {
    const { start, reload } = open(container(null, () => new Promise(() => undefined)))
    await vi.advanceTimersByTimeAsync(LOOK_MS - 1)
    expect(start).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([
    ['active', ACTIVE],
    ['becoming active', ACTIVATING],
  ])('loads the page again, with nothing started, when it was missed by a worker that is %s', async (_, found) => {
    const { start, reload } = open(container(null, finds(found)))
    await vi.advanceTimersByTimeAsync(GOING_MS - 1)

    expect(reload).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  it('starts on a page the worker takes while the browser is asked', async () => {
    const workers = { controller: null as object | null, getRegistration: () => Promise.resolve(ACTIVE) }
    const { start, reload } = open(workers as unknown as ServiceWorkerContainer)
    workers.controller = {}
    await vi.advanceTimersByTimeAsync(0)

    expect(start).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('starts when the page comes back still without its worker, however often it is opened in that tab', async () => {
    open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(0)
    const second = open(container(null, finds(ACTIVE)))
    const third = open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(0)

    expect([second, third].map(({ start }) => start.mock.calls.length)).toEqual([1, 1])
    expect([second, third].map(({ reload }) => reload.mock.calls.length)).toEqual([0, 0])
  })

  it('starts with no network, and keeps its one reload for later', async () => {
    const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const offline = open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(0)
    expect(offline.start).toHaveBeenCalledTimes(1)
    expect(offline.reload).not.toHaveBeenCalled()

    line.mockReturnValue(true)
    const online = open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(0)
    expect(online.reload).toHaveBeenCalledTimes(1)
  })

  it.each(['getItem', 'setItem'] as const)('starts where the tab cannot keep the mark (%s)', async (method) => {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const { start, reload } = open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(0)

    expect(start).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('calls the reload off and starts when no page has come of it', async () => {
    const stop = vi.spyOn(window, 'stop').mockImplementation(() => undefined)
    const { start } = open(container(null, finds(ACTIVE)))
    await vi.advanceTimersByTimeAsync(GOING_MS)

    expect(stop).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
  })
})
