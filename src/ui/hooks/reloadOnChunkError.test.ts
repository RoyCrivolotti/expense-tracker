import { describe, expect, it, vi } from 'vitest'
import { reloadOnChunkError } from './reloadOnChunkError'

function memory() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (
      k: string,
      v: string,
    ) => void data.set(k, v),
  }
}

function setup(
  buildId = 'abc123',
  storage: ReturnType<typeof memory> | undefined = memory(),
) {
  const target = new EventTarget() as unknown as Window
  const navigation = new EventTarget()
  const reload = vi.fn()
  const stop = reloadOnChunkError(target, storage, buildId, reload, navigation)
  return { target, navigation, reload, storage, stop }
}

/** What the Navigation API says of a navigation as it starts. */
function navigate(
  sameDocument: boolean,
  downloadRequest: string | null = null,
) {
  return Object.assign(new Event('navigate'), { destination: { sameDocument }, downloadRequest })
}

const preloadError = () => new Event('vite:preloadError', { cancelable: true })
function rejection(message: string) {
  return Object.assign(new Event('unhandledrejection'), { reason: new Error(message) })
}

describe('reloadOnChunkError', () => {
  it('reloads when a chunk fails to load', () => {
    const { target, reload } = setup()
    target.dispatchEvent(preloadError())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads only once for a build, so a chunk that still fails does not loop', () => {
    const { target, reload } = setup()
    target.dispatchEvent(preloadError())
    target.dispatchEvent(preloadError())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('gives the next build its own reload', () => {
    const storage = memory()
    const first = setup('one', storage)
    first.target.dispatchEvent(preloadError())
    const second = setup('two', storage)
    second.target.dispatchEvent(preloadError())
    expect(second.reload).toHaveBeenCalledTimes(1)
  })

  it('catches the wording of a failed dynamic import that arrives as an unhandled rejection', () => {
    const { target, reload } = setup()
    target.dispatchEvent(rejection('Importing a module script failed.'))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload for an import that failed because the page is being left, and keeps the reload for a real one', () => {
    const { target, reload, storage } = setup()
    target.dispatchEvent(new Event('beforeunload'))
    target.dispatchEvent(preloadError())
    target.dispatchEvent(rejection('Importing a module script failed.'))
    expect(reload).not.toHaveBeenCalled()
    expect(storage?.getItem('chunk-reload-build')).toBeNull()
  })

  it('does not reload for an import that failed after a navigation to another page started, with no beforeunload', () => {
    const { target, navigation, reload, storage } = setup()
    navigation.dispatchEvent(navigate(false))
    target.dispatchEvent(preloadError())
    target.dispatchEvent(rejection('Importing a module script failed.'))
    expect(reload).not.toHaveBeenCalled()
    expect(storage?.getItem('chunk-reload-build')).toBeNull()
  })

  it.each([
    ['a move between screens of the app', navigate(true)],
    ['a download', navigate(false, 'export.csv')],
  ])('still reloads for a missing chunk after %s', (_what, event) => {
    const { target, navigation, reload } = setup()
    navigation.dispatchEvent(event)
    target.dispatchEvent(preloadError())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stops listening for the page being left when told', () => {
    const { target, navigation, stop } = setup()
    const removed = vi.spyOn(target, 'removeEventListener')
    const removedFromNavigation = vi.spyOn(navigation, 'removeEventListener')
    stop()
    expect(removed.mock.calls.map(([type]) => type)).toEqual(
      expect.arrayContaining(['beforeunload', 'pageshow', 'pointerdown', 'keydown']),
    )
    expect(removedFromNavigation.mock.calls.map(([type]) => type)).toEqual(['navigate'])
  })

  it.each(['pageshow', 'pointerdown', 'keydown'])('counts failures again once %s shows the page stayed', (sign) => {
    const { target, reload } = setup()
    target.dispatchEvent(new Event('beforeunload'))
    target.dispatchEvent(new Event(sign))
    target.dispatchEvent(preloadError())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('ignores other rejections, does not reload without storage to guard it, and stops when told', () => {
    const { target, reload, stop } = setup()
    target.dispatchEvent(rejection('Network request failed'))
    expect(reload).not.toHaveBeenCalled()

    const bare = new EventTarget() as unknown as Window
    const bareReload = vi.fn()
    reloadOnChunkError(bare, undefined, 'x', bareReload)
    bare.dispatchEvent(preloadError())
    expect(bareReload).not.toHaveBeenCalled()

    stop()
    target.dispatchEvent(preloadError())
    expect(reload).not.toHaveBeenCalled()
  })
})
