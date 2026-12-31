import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GOING_MS, reloadOnce, reloadPage, reloadWouldHelp } from './pageReload'

const FLAG = 'chunk-reload-build'
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  sessionStorage.clear()
  document.head.innerHTML = ''
  fetchMock = vi.fn(() => Promise.resolve(new Response('')))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const asked = () => fetchMock.mock.calls as [string, RequestInit][]

describe('reloadWouldHelp', () => {
  it('is true when the server answers for the page, also with a page of its own to pass first', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 403 }))
    expect(await reloadWouldHelp()).toBe(true)
    expect(asked()[0]).toEqual([
      window.location.href,
      expect.objectContaining({ method: 'HEAD', cache: 'no-store', redirect: 'manual' }),
    ])
  })

  it('is false with no network, since the reload would end on the browser’s own error page', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await reloadWouldHelp()).toBe(false)
  })

  it.each([undefined, {}])(
    'is false when the server is in trouble, with a worker or without: %s',
    async (controller) => {
      fetchMock.mockResolvedValue(new Response('', { status: 503 }))
      vi.stubGlobal('navigator', { serviceWorker: { controller } })
      expect(await reloadWouldHelp()).toBe(false)
    },
  )

  it('is true with no network when a service worker answers for the page', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('navigator', { serviceWorker: { controller: {} } })
    expect(await reloadWouldHelp()).toBe(true)
  })

  it('asks past the cache for every file the page has named, where WebKit keeps a failed answer across reloads', async () => {
    document.head.innerHTML =
      '<script type="module" src="/assets/index-a.js"></script>' +
      '<link rel="modulepreload" href="/assets/shared-b.js"><link rel="stylesheet" href="/assets/index-c.css">' +
      '<link rel="icon" href="/favicon.svg">'
    await reloadWouldHelp()
    const files = asked().filter(([, how]) => how.cache === 'no-cache')
    expect(files.map(([address]) => new URL(address).pathname)).toEqual([
      '/assets/index-a.js',
      '/assets/shared-b.js',
      '/assets/index-c.css',
    ])
  })
})

describe('reloadPage', () => {
  it('takes no input until the next page is there, and gives this one back if none comes', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    const stop = vi.fn()
    vi.stubGlobal('location', { reload })
    vi.stubGlobal('stop', stop)
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    reloadPage()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(document.body.inert).toBe(true)
    expect(document.activeElement).not.toBe(field)
    expect(stop).not.toHaveBeenCalled()

    vi.advanceTimersByTime(GOING_MS)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(document.body.inert).toBe(false)
    field.remove()
    vi.useRealTimers()
  })

  it('gives a reload asked for again the whole of its time', () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    vi.stubGlobal('location', { reload: vi.fn() })
    vi.stubGlobal('stop', stop)
    reloadPage()
    vi.advanceTimersByTime(GOING_MS - 1)
    reloadPage()
    vi.advanceTimersByTime(GOING_MS - 1)
    expect(stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(stop).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

describe('reloadOnce', () => {
  it('reloads once for each of two builds that a server hands out in turn', async () => {
    const reload = vi.fn()
    for (const build of ['one', 'two', 'one', 'two']) await reloadOnce(build, undefined, reload)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('reloads once for a build, so a file that still fails does not loop, and the next build has its own go', async () => {
    const reload = vi.fn()
    expect(await reloadOnce('one', undefined, reload)).toBe(true)
    expect(await reloadOnce('one', undefined, reload)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(await reloadOnce('two', undefined, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('reloads once when two parts fail at the same moment', async () => {
    const reload = vi.fn()
    await Promise.all([reloadOnce('one', undefined, reload), reloadOnce('one', undefined, reload)])
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload, and keeps its one go, when the server does not answer', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const reload = vi.fn()
    expect(await reloadOnce('one', undefined, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(FLAG)).toBeNull()
  })

  it('does not reload over something open, also when it opened while the server was being asked', async () => {
    const reload = vi.fn()
    expect(await reloadOnce('one', () => true, reload)).toBe(false)
    const held = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    expect(await reloadOnce('one', held, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(FLAG)).toBeNull()
  })

  it.each(['getItem', 'setItem'] as const)(
    'does not reload where %s fails, with nothing to stop a loop',
    async (method) => {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      const reload = vi.fn()
      expect(await reloadOnce('one', undefined, reload)).toBe(false)
      expect(reload).not.toHaveBeenCalled()
    },
  )
})
