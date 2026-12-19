import { afterEach, describe, expect, it, vi } from 'vitest'
import { isPageLeaving, watchPageLeaving } from './pageLeaving'

let stop: () => void = () => undefined
afterEach(() => stop())

function setup() {
  const target = new EventTarget() as unknown as Window
  const navigation = new EventTarget()
  stop = watchPageLeaving(target, navigation)
  return { target, navigation }
}

/** What the Navigation API says of a navigation as it starts. */
const navigate = (
  sameDocument: boolean,
  downloadRequest: string | null = null,
) => Object.assign(new Event('navigate'), { destination: { sameDocument }, downloadRequest })

describe('isPageLeaving', () => {
  it('is true once the browser says the page is about to unload', () => {
    const { target } = setup()
    expect(isPageLeaving()).toBe(false)
    target.dispatchEvent(new Event('beforeunload'))
    expect(isPageLeaving()).toBe(true)
  })

  it('is true once a navigation to another page starts, where no beforeunload is sent', () => {
    const { navigation } = setup()
    navigation.dispatchEvent(navigate(false))
    expect(isPageLeaving()).toBe(true)
  })

  it.each([
    ['a move between screens of the app', navigate(true)],
    ['a download', navigate(false, 'export.csv')],
  ])('stays false for %s', (_what, event) => {
    const { navigation } = setup()
    navigation.dispatchEvent(event)
    expect(isPageLeaving()).toBe(false)
  })

  it.each(['pageshow', 'pointerdown', 'keydown'])('is false again once %s shows the page stayed', (sign) => {
    const { target } = setup()
    target.dispatchEvent(new Event('beforeunload'))
    target.dispatchEvent(new Event(sign))
    expect(isPageLeaving()).toBe(false)
  })

  it('works without the Navigation API, and stops listening when told', () => {
    const target = new EventTarget() as unknown as Window
    const removed = vi.spyOn(target, 'removeEventListener')
    watchPageLeaving(target)()
    target.dispatchEvent(new Event('beforeunload'))
    expect(isPageLeaving()).toBe(false)
    expect(removed.mock.calls.map(([type]) => type)).toEqual(['beforeunload', 'pageshow', 'pointerdown', 'keydown'])
  })
})
