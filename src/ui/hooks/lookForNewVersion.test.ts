import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOK_GAP_MS, lookForNewVersion } from './lookForNewVersion'
import { holdUpdateReload, resetUpdateReloadHoldForTests } from './updateReloadHold'

const update = vi.fn<() => Promise<void>>()
let registration: { update: typeof update } | undefined
const container = { getRegistration: () => Promise.resolve(registration) } as unknown as ServiceWorkerContainer
let stop: () => void

function turn(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

/** The app is left for `ms` and looked at again. */
async function awayFor(ms: number) {
  turn('hidden')
  await vi.advanceTimersByTimeAsync(ms)
  turn('visible')
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  update.mockReset().mockResolvedValue(undefined)
  registration = { update }
  stop = lookForNewVersion(container)
})

afterEach(() => {
  stop()
  resetUpdateReloadHoldForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('lookForNewVersion', () => {
  it('looks when the app is looked at again, and not as it is left', async () => {
    await vi.advanceTimersByTimeAsync(LOOK_GAP_MS)
    turn('hidden')
    await vi.advanceTimersByTimeAsync(0)
    expect(update).not.toHaveBeenCalled()
    turn('visible')
    await vi.advanceTimersByTimeAsync(0)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('does not look on every return, counting from the start and then from the last look', async () => {
    await awayFor(LOOK_GAP_MS - 1)
    expect(update).not.toHaveBeenCalled()
    await awayFor(1)
    expect(update).toHaveBeenCalledTimes(1)
    await awayFor(LOOK_GAP_MS - 1)
    expect(update).toHaveBeenCalledTimes(1)
    await awayFor(1)
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('does not look while a form is open, and does on the first return after it closes', async () => {
    const release = holdUpdateReload()
    await awayFor(LOOK_GAP_MS)
    expect(update).not.toHaveBeenCalled()
    release()
    await awayFor(1)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('says nothing when the look fails, and looks again on the next return', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      update.mockRejectedValueOnce(new TypeError('Load failed'))
      await awayFor(LOOK_GAP_MS)
      await awayFor(1)
      expect(update).toHaveBeenCalledTimes(2)
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('looks when the network is back after a look that failed, and when a kept page is put back', async () => {
    update.mockRejectedValueOnce(new TypeError('Load failed'))
    await awayFor(LOOK_GAP_MS)
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(update).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(LOOK_GAP_MS)
    expect(update).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('pageshow'))
    await vi.advanceTimersByTimeAsync(0)
    expect(update).toHaveBeenCalledTimes(3)
  })

  it('does nothing where no worker is registered, or there are no workers', async () => {
    registration = undefined
    await awayFor(LOOK_GAP_MS)
    stop()
    stop = lookForNewVersion(undefined)
    await awayFor(LOOK_GAP_MS)
    expect(update).not.toHaveBeenCalled()
  })

  it('stops when told to', async () => {
    stop()
    await awayFor(LOOK_GAP_MS)
    expect(update).not.toHaveBeenCalled()
  })
})
