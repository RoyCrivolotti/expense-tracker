import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { isLocal, stopLeaving } from '#scripts/stayLocal.mjs'

interface Leaving {
  stopped: string[]
  left: string[]
}
const seen = () => (window as unknown as { __leaving: Leaving }).__leaving

describe('what counts as the local server', () => {
  it.each(['http://127.0.0.1:5391/', 'http://localhost:8788/x', 'http://[::1]:1/', 'about:blank', 'data:text/csv,a'])(
    '%s does',
    (url) => expect(isLocal(url)).toBe(true),
  )
  it.each([
    'https://www.icloud.com/shortcuts/example',
    'shortcuts://run-shortcut?name=x',
    'shortcuts://localhost/x',
    'https://localhost.example.com/',
    'mailto:a@example.com',
  ])('%s does not', (url) => expect(isLocal(url)).toBe(false))
})

describe('the guard in the page', () => {
  const opened = vi.fn()
  beforeAll(() => {
    window.open = opened
    stopLeaving(isLocal)
  })
  afterEach(() => {
    document.body.replaceChildren()
    seen().stopped.length = 0
    seen().left.length = 0
    opened.mockReset()
  })
  const press = (html: string) => {
    document.body.innerHTML = html
    const target = document.querySelector('[data-press]') ?? document.querySelector('a')
    // False once something has stopped it.
    return target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  }

  it.each([
    ['a shared shortcut in a new window', '<a href="https://www.icloud.com/shortcuts/x" target="_blank">x</a>'],
    ["an app's own address", '<a href="shortcuts://open-shortcut?name=x">x</a>'],
    ['a press on what is inside the link', '<a href="shortcuts://open-shortcut?name=x"><b data-press>x</b></a>'],
  ])('stops %s and notes where it led', (_name, html) => {
    expect(press(html)).toBe(false)
    expect(seen().stopped).toEqual([document.querySelector('a')?.getAttribute('href')])
    expect(seen().left).toEqual([])
  })

  it('stops a link pressed from a script while it is not in the page, and lets one inside the app through', () => {
    const link = document.createElement('a')
    link.append(document.createElement('b'))
    const followed = vi.fn((event: Event) => event.preventDefault())
    link.addEventListener('click', followed)
    link.href = 'shortcuts://open-shortcut?name=x'
    link.click()
    ;(link.firstChild as HTMLElement).click()
    expect(followed).not.toHaveBeenCalled()
    expect(seen().stopped).toEqual([link.href, link.href])
    link.href = '#there'
    link.click()
    expect(followed).toHaveBeenCalledOnce()
  })

  it('leaves a link inside the app, and a button, alone', () => {
    expect(press('<a href="#there">x</a>')).toBe(true)
    expect(press('<button data-press>x</button>')).toBe(true)
    expect(seen()).toEqual({ stopped: [], left: [] })
  })

  it('opens no window elsewhere from a script, and says one was asked for', () => {
    expect(window.open('https://example.com/')).toBeNull()
    expect(opened).not.toHaveBeenCalled()
    expect(seen().left).toEqual(['https://example.com/'])
    window.open('about:blank')
    expect(opened).toHaveBeenCalledOnce()
  })

  it.each([
    ['sent from a script', '<form action="https://example.com/"></form>'],
    [
      'sent by a button with an address of its own',
      '<form action="/in"><button formaction="https://example.com/" /></form>',
    ],
  ])('stops a form %s', (_name, html) => {
    document.body.innerHTML = html
    const button = document.querySelector('button')
    if (button) button.click()
    else document.querySelector('form')?.submit()
    expect(seen().left).toEqual(['https://example.com/'])
  })
})
