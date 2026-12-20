import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_WAIT_MS, guardStart } from './startGuard'
import { GOING_MS } from './pageReload'
import { isPageLeaving } from './pageLeaving'
import { CANT_REACH, WENT_WRONG } from './startMessages'
import { problemLine } from '../ui/access/signInWords'

let reload: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>
let listeners: [EventTarget, string, EventListener, boolean][]

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  document.head.innerHTML = ''
  document.body.innerHTML = '<div id="root"></div>'
  reload = vi.fn()
  fetchMock = vi.fn(() => Promise.resolve(new Response('')))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('location', { ...window.location, reload })
  vi.spyOn(window, 'stop').mockImplementation(() => undefined)
  listeners = []
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as typeof window.addEventListener
    vi.spyOn(target as Window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => {
      listeners.push([target, ...(args as unknown as [string, EventListener, boolean])])
      add(...args)
    })
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.inert = false
  for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture)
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
    await settle()
    expect(fetchMock).toHaveBeenCalled()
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

  const OTHER = 'https://elsewhere.example/font.css'
  const byLink = () => Object.assign(document.createElement('link'), { rel: 'stylesheet', href: OTHER })
  const byImport = () => Object.assign(document.createElement('style'), { textContent: `@import url(${OTHER})` })
  it.each([
    ['a link', 'never answers', 'before', byLink, false],
    ['a link', 'never answers', 'after', byLink, false],
    ['a link', 'fails or is refused', 'before', byLink, true],
    ['a link', 'fails or is refused', 'after', byLink, true],
    ['an @import', 'never answers', 'before', byImport, false],
    ['an @import', 'never answers', 'after', byImport, false],
    ['an @import', 'fails or is refused', 'before', byImport, true],
    ['an @import', 'fails or is refused', 'after', byImport, true],
  ])(
    'leaves the app to be used when a stylesheet of another site, by %s, %s, put there %s the page was read',
    async (_by, _ends, when, make, fails) => {
      guardStart('one')
      const file = make()
      if (when === 'before') document.head.append(file)
      document.dispatchEvent(new Event('readystatechange'))
      if (when === 'after') document.head.append(file)
      appStarts()
      if (fails) file.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(2 * START_WAIT_MS)
      expect(message()).toBeNull()
      expect(app().inert).toBeFalsy()
      expect(reload).not.toHaveBeenCalled()
      expect([...document.head.children]).toEqual([file])
    },
  )

  it('says nothing of an error in it', async () => {
    guardStart('one')
    window.dispatchEvent(new ErrorEvent('error', { message: 'broken', filename: 'https://elsewhere.example/x.js' }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(message()).toBeNull()
  })
})

const styles = () => document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')!
/** How the second ask for a stylesheet of the start, or a later one, ends. */
async function secondAsk(ends: 'load' | 'error') {
  if (ends === 'load') comes(styles())
  else styles().dispatchEvent(new Event(ends))
  await settle()
}
/** jsdom loads nothing. Returns the media the sheet then applies to. */
function comes(link: HTMLLinkElement) {
  const media = { mediaText: link.media }
  Object.defineProperty(link, 'sheet', { value: { media } })
  link.dispatchEvent(new Event('load'))
  return media.mediaText
}
/** A stylesheet `index.html` names, with the page read to its end. */
function named() {
  const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/index-b.css' })
  document.head.append(link)
  document.dispatchEvent(new Event('readystatechange'))
  return link
}
const app = () => document.getElementById('root')!

describe('guardStart, when a stylesheet of the start does not load', () => {
  it('asks for it again in the page, and treats a second failure like any other file', async () => {
    guardStart('one')
    failingFile('link')
    expect(styles().href).toMatch(/index-a\.css\?retry=\d+$/)
    expect(reload).not.toHaveBeenCalled()
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('link[rel=stylesheet]')).toHaveLength(1)
  })

  it('covers an app that is drawn without it, which cannot be used, and the button reloads', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    guardStart('one')
    failingFile('link')
    await secondAsk('error')
    expect(app().inert).toBe(true)
    appStarts()
    await settle()
    expect(message()).toBe(CANT_REACH)
    fetchMock.mockResolvedValue(new Response(''))
    button().click()
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['reloads once', null, 1, null],
    ['says so once that reload is used', 'one', 0, CANT_REACH],
  ])('%s when the failure comes once the app is drawn', async (_, spent, reloads, said) => {
    if (spent) sessionStorage.setItem('chunk-reload-build', spent)
    guardStart('one')
    appStarts()
    failingFile('link')
    expect(message()).toBeNull()
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(reloads)
    expect(message()).toBe(said)
    expect(app().inert).toBe(true)
  })

  it('says nothing, and leaves the app to be used, when the second ask gets it', async () => {
    guardStart('one')
    appStarts()
    failingFile('link')
    await secondAsk('load')
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
    expect(app().inert).toBeFalsy()
  })

  it.each(['click', 'input'])('does not reload by itself over an app that is in use: %s', async (sign) => {
    guardStart('one')
    appStarts()
    app().firstElementChild!.dispatchEvent(new Event(sign, { bubbles: true }))
    failingFile('link')
    await secondAsk('error')
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBe(CANT_REACH)
  })

  it('nor when it was used while the server was asked', async () => {
    let answer: () => void = () => undefined
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = () => resolve(new Response('')))))
    guardStart('one')
    appStarts()
    failingFile('link')
    await secondAsk('error')
    app().firstElementChild!.dispatchEvent(new Event('input', { bubbles: true }))
    answer()
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBe(CANT_REACH)
  })

  it('gives the app back as it was when a press gets it, with no reload', async () => {
    guardStart('one')
    appStarts()
    app().firstElementChild!.dispatchEvent(new Event('input', { bubbles: true }))
    failingFile('link')
    await secondAsk('error')
    button().click()
    await secondAsk('load')
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
    expect(app().inert).toBe(false)
  })

  it('gives the button back when the reload of a press brought no page', async () => {
    sessionStorage.setItem('chunk-reload-build', 'one')
    guardStart('one')
    failingFile('script')
    await settle()
    button().click()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(GOING_MS - 1)
    expect(button().ariaDisabled).toBe('true')
    await vi.advanceTimersByTimeAsync(1)
    expect(button().ariaDisabled).toBe('false')
  })

  it('says so when the reload it made by itself brought no page', async () => {
    guardStart('one')
    appStarts()
    failingFile('link')
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(message()).toBeNull()
    await vi.advanceTimersByTimeAsync(GOING_MS)
    expect(message()).toBe(CANT_REACH)
    expect(document.body.inert).toBe(false)
  })

  it('asks for it once more and no further when it fails before the page has been read', async () => {
    guardStart('one')
    failingFile('link')
    const second = styles()
    await secondAsk('error')
    expect(styles()).toBe(second)
    // Read to its end only now, which must not make it one that is still to come.
    document.dispatchEvent(new Event('readystatechange'))
    appStarts()
    await vi.advanceTimersByTimeAsync(GOING_MS)
    button().click()
    expect(styles()).not.toBe(second)
  })

  it('knows of a page being left from the Navigation API, the only sign an iPhone gives', () => {
    const navigation = new EventTarget()
    vi.stubGlobal('navigation', navigation)
    guardStart('one')
    expect(isPageLeaving()).toBe(false)
    navigation.dispatchEvent(Object.assign(new Event('navigate'), { destination: { sameDocument: false } }))
    expect(isPageLeaving()).toBe(true)
    window.dispatchEvent(new Event('pageshow'))
  })

  it('goes on to the reload when a press has no answer for the file', async () => {
    guardStart('one')
    appStarts()
    app().firstElementChild!.dispatchEvent(new Event('input', { bubbles: true }))
    failingFile('link')
    await secondAsk('error')
    button().click()
    await vi.advanceTimersByTimeAsync(19_900)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads for a press when a script is missing too, which only a reload gets', async () => {
    sessionStorage.setItem('chunk-reload-build', 'one')
    guardStart('one')
    failingFile('link')
    failingFile('script')
    await settle()
    expect(message()).toBe(CANT_REACH)
    button().click()
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits while the page is being left, which ends its requests, and says so if it stayed', async () => {
    guardStart('one')
    appStarts()
    window.dispatchEvent(new Event('beforeunload'))
    failingFile('link')
    await secondAsk('error')
    await vi.advanceTimersByTimeAsync(GOING_MS)
    expect(reload).not.toHaveBeenCalled()
    expect(message()).toBeNull()
    app().firstElementChild!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(GOING_MS)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('hears of one that had failed as the page was read to its end, though it looks loaded by then', async () => {
    guardStart('one')
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/index-b.css' })
    Object.defineProperty(link, 'sheet', { value: {} })
    document.head.append(link)
    document.dispatchEvent(new Event('readystatechange'))
    appStarts()
    link.dispatchEvent(new Event('error'))
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('leaves alone a stylesheet that no line of the page named, which is a part’s', async () => {
    guardStart('one')
    const ofStart = named()
    appStarts()
    const part = failingFile('link')
    await settle()
    expect(part.isConnected).toBe(true)
    // As `loadPart` asks for one again.
    part.setAttribute('href', '/assets/index-a.css?retry=1')
    part.dispatchEvent(new Event('error'))
    await settle()
    expect(reload).not.toHaveBeenCalled()
    ofStart.dispatchEvent(new Event('error'))
    expect(ofStart.isConnected).toBe(false)
  })
})

describe('guardStart, when a stylesheet of the start does not come', () => {
  it('says so over the app, of which a browser may show nothing, and goes when it comes', async () => {
    guardStart('one')
    const link = named()
    appStarts()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBe(CANT_REACH)
    expect(app().inert).toBe(true)
    // Nothing would be painted otherwise, the message included.
    expect(link.media).toBe('print')
    expect(comes(link)).toBe('all')
    expect(message()).toBeNull()
    expect(app().inert).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('lets the message be seen when another has failed and it is still on its way', async () => {
    sessionStorage.setItem('chunk-reload-build', 'one')
    guardStart('one')
    const failed = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/index-a.css' })
    document.head.append(failed)
    const pending = named()
    appStarts()
    failed.dispatchEvent(new Event('error'))
    await secondAsk('error')
    expect(message()).toBe(CANT_REACH)
    expect(pending.media).toBe('print')
  })

  it('goes too when it comes after a press that was no help', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    guardStart('one')
    named()
    appStarts()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    button().click()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(message()).toBe(CANT_REACH)
    expect(button().ariaDisabled).toBe('false')
    comes(styles())
    expect(message()).toBeNull()
  })

  it('is left to come by a press, which asks again only for one that failed', async () => {
    sessionStorage.setItem('chunk-reload-build', 'one')
    guardStart('one')
    const failed = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/index-a.css' })
    document.head.append(failed)
    const coming = named()
    appStarts()
    failed.dispatchEvent(new Event('error'))
    await secondAsk('error')
    const second = styles()
    button().click()
    const third = styles()
    expect(third).not.toBe(second)
    expect(coming.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    comes(third)
    comes(coming)
    await settle()
    expect(message()).toBeNull()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads for the press when it fails after it, and not a second time by itself', async () => {
    guardStart('one')
    const link = named()
    appStarts()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    button().click()
    link.dispatchEvent(new Event('error'))
    await settle()
    expect(reload).not.toHaveBeenCalled()
    await secondAsk('error')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('chunk-reload-build')).toBeNull()
  })

  it('is not waited for when it had come before the page was read to its end', async () => {
    guardStart('one')
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/index-b.css' })
    document.head.append(link)
    comes(link)
    document.dispatchEvent(new Event('readystatechange'))
    appStarts()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBeNull()
  })

  it('is not mixed up with a part’s that is on its way when the page has loaded', async () => {
    guardStart('one')
    comes(named())
    appStarts()
    // `named` again: a stylesheet put there later, and the page's next state.
    named()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBeNull()
  })

  it('keeps the keyboard out of an app that is drawn under the message', async () => {
    guardStart('one')
    const link = named()
    await vi.advanceTimersByTimeAsync(START_WAIT_MS)
    expect(message()).toBe(CANT_REACH)
    appStarts()
    await settle()
    expect(app().inert).toBe(true)
    comes(link)
    expect(message()).toBeNull()
    expect(app().inert).toBe(false)
  })

  it('does not say that something went wrong over an app that only waits for it', async () => {
    guardStart('one')
    named()
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'broken', filename: new URL('/assets/index-a.js', location.href).href }),
    )
    appStarts()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(message()).toBeNull()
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
