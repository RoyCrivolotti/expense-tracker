import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPageLeaving } from '#src/boot/pageLeaving.ts'
import { recoverPage } from './recoverPage'
import { holdUpdateReload, resetUpdateReloadHoldForTests } from './updateReloadHold'

const reload = vi.fn()
const built = { production: true, build: 'one' }

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  reload.mockClear()
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('')))
  vi.stubGlobal('location', { ...window.location, href: 'http://localhost/', reload })
})
afterEach(() => {
  resetUpdateReloadHoldForTests()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Whether the failure is to be told, after `ms`. */
async function told(
  ms: number,
  as = built,
) {
  let settled = false
  void recoverPage(as).then(() => (settled = true))
  await vi.advanceTimersByTimeAsync(ms)
  return settled
}

describe('recoverPage', () => {
  it('reloads the page, and tells nobody unless the page is still there long after', async () => {
    expect(await told(0)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('tells at once when the one reload is spent, and when something is open', async () => {
    await told(0)
    expect(await told(0)).toBe(true)
    const release = holdUpdateReload()
    expect(await told(0, { ...built, build: 'two' })).toBe(true)
    release()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('leaves a page that is being left alone, and tells if it stays', async () => {
    const target = new EventTarget() as unknown as Window
    const stop = watchPageLeaving(target)
    target.dispatchEvent(new Event('beforeunload'))
    expect(await told(9_000)).toBe(false)
    expect(await told(10_000)).toBe(true)
    expect(reload).not.toHaveBeenCalled()
    stop()
  })

  it('never reloads a dev server’s page', async () => {
    expect(await told(0, { ...built, production: false })).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  })
})
