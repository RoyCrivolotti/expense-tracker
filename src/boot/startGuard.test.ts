import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_WAIT_MS, guardStart } from './startGuard'
import { CANT_REACH, WENT_WRONG } from './startMessages'
import { problemLine } from '../ui/access/signInWords'

let reload: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>
let listeners: [string, EventListener, boolean][]

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  document.head.innerHTML = ''
  document.body.innerHTML = '<div id="root"></div>'
  reload = vi.fn()
  fetchMock = vi.fn(() => Promise.resolve(new Response('')))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('location', { ...window.location, reload })
  listeners = []
  const add = window.addEventListener.bind(window)
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => {
    listeners.push(args as unknown as [string, EventListener, boolean])
    add(...args)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.inert = false
  for (const [type, listener, capture] of listeners) window.removeEventListener(type, listener, capture)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const inside = () => document.getElementById('start-message')?.shadowRoot
const message = () => inside()?.querySelector('p')?.textContent ?? null
const button = () => inside()!.querySelector('button')!
const appStarts = () => document.getElementById('root')!.append(document.createElement('main'))
const settle = () => vi.advanceTimersByTimeAsync(0)

function failingFile(
  tag: 'script' | 'link',
  from = '',
) {
  const file = document.createElement(tag)
  if (file instanceof HTMLLinkElement) Object.assign(file, { rel: 'stylesheet', href: `${from}/assets/index-a.css` })
  else Object.assign(file, { src: `${from}/assets/index-a.js` })
  document.head.append(file)
  file.dispatchEvent(new Event('error'))
  return file
}

describe('guardStart, when a script of the start does not load', () => {
  it('reloads once, and says so with a button the second time', async () => {
    guardStart('one')
    failingFile('script')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(message()).toBeNull()

    guardStart('one')
    failingFile('script')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(message()).toBe(CANT_REACH)
    button().click()
    await settle()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('writes no style into the page, which its Content-Security-Policy would refuse', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    guardStart('one')
    failingFile('script')
    await settle()
    expect(message()).toBe(CANT_REACH)
    expect(inside()?.querySelector('style, [style]')).toBeNull()
    expect(inside()?.adoptedStyleSheets).toHaveLength(1)
  })

  it('does not reload with no network, and the button can be pressed again when a press did not help', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    guardStart('one')
    failingFile('script')
    await settle()
    expect(message()).toBe(CANT_REACH)
    button().click()
    button().click()
    expect(button().ariaDisabled).toBe('true')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(button().ariaDisabled).toBe('false')
  })

  it('leaves alone a file that fails once the app is up', async () => {
    guardStart('one')
    appStarts()
    failingFile('script')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
  })
})

describe('guardStart, when the app arrives while the server is asked', () => {
  /** The server's answer, held back until the function returned is called. */
  function heldAnswer() {
    let answer: () => void = () => undefined
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = () => resolve(new Response('')))))
    return async () => {
      answer()
      await settle()
    }
  }

  it('does not reload over it for a press on the button', async () => {
    guardStart('one')
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    const answer = heldAnswer()
    button().click()
    appStarts()
    await answer()
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
  })
})

describe('guardStart, when something that is not the app’s fails', () => {
  it.each(['script', 'link'] as const)('lets the app start without a %s of another site', async (tag) => {
    guardStart('one')
    const file = failingFile(tag, 'https://elsewhere.example')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
    expect(file.isConnected).toBe(true)
  })

  it('says nothing of an error in it', async () => {
    guardStart('one')
    window.dispatchEvent(new ErrorEvent('error', { message: 'broken', filename: 'https://elsewhere.example/x.js' }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(message()).toBeNull()
  })
})

describe('guardStart, when a stylesheet of the start does not load', () => {
  it('asks for it again in the page, and treats a second failure like any other file', async () => {
    guardStart('one')
    failingFile('link')
    const again = document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')!
    expect(again.href).toMatch(/index-a\.css\?retry=\d+$/)
    expect(reload).not.toHaveBeenCalled()
    again.dispatchEvent(new Event('error'))
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('covers an app that is drawn without it, which cannot be used, and the button reloads', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    guardStart('one')
    failingFile('link')
    document.querySelector('link[rel=stylesheet]')!.dispatchEvent(new Event('error'))
    expect(document.getElementById('root')!.inert).toBe(true)
    appStarts()
    await settle()
    expect(message()).toBe(CANT_REACH)
    fetchMock.mockResolvedValue(new Response(''))
    button().click()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('guardStart, when nothing comes', () => {
  it('says so after a while, and goes when the app arrives after all', async () => {
    guardStart('one')
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBe(CANT_REACH)
    expect(reload).not.toHaveBeenCalled()
    appStarts()
    await settle()
    expect(message()).toBeNull()
  })

  it('says nothing when the app is there', async () => {
    guardStart('one')
    appStarts()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBeNull()
  })

  it.each([
    [false, WENT_WRONG],
    [true, null],
  ])('after an error while it starts, with the app drawn all the same: %s', async (drawn, said) => {
    guardStart('one')
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'broken', filename: new URL('/assets/index-a.js', location.href).href }),
    )
    if (drawn) appStarts()
    await vi.advanceTimersByTimeAsync(1000)
    expect(message()).toBe(said)
  })
})

it('says the two things the sign-in screen says, in the same words', () => {
  expect(problemLine({ line: 'unreachable' })).toBe(CANT_REACH)
  expect(problemLine({ line: 'keel-error' })).toBe(WENT_WRONG)
})
