import { describe, expect, it } from 'vitest'
import { surfaceHere } from './surfaceHere'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const SAFARI_ON_MAC = `${MAC} Version/26.0 Safari/605.1.15`
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const CHROMEBOOK = LINUX.replace('X11; Linux x86_64', 'X11; CrOS x86_64 14541.0.0')
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const OLD_IPAD = IPHONE.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS')
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const ANDROID_TABLET = ANDROID.replace(' Mobile', '')
const FIREFOX_TABLET = 'Mozilla/5.0 (Android 15; Tablet; rv:146.0) Gecko/146.0 Firefox/146.0'

interface Device {
  ua: string
  touch?: number
  /** The main pointer is a finger. */
  finger?: boolean
  standalone?: boolean
}

const on = ({ ua, touch = 0, finger = false, standalone }: Device) =>
  surfaceHere(
    { userAgent: ua, maxTouchPoints: touch, ...(standalone === undefined ? {} : { standalone }) },
    (query) => query === '(pointer: coarse)' && finger,
  )

describe('a phone or a tablet', () => {
  it.each<[string, Device]>([
    ['an iPhone in Safari', { ua: IPHONE, touch: 5, finger: true, standalone: false }],
    ['an iPhone’s Home Screen app', { ua: IPHONE, touch: 5, finger: true, standalone: true }],
    ['an iPhone that asks for the desktop site', { ua: SAFARI_ON_MAC, touch: 5, finger: true, standalone: false }],
    ['an iPad, which says it is a Mac', { ua: SAFARI_ON_MAC, touch: 5, finger: true, standalone: false }],
    ['an iPad’s Home Screen app', { ua: MAC, touch: 5, finger: true, standalone: true }],
    ['an iPad’s Home Screen app with a trackpad', { ua: MAC, touch: 5, finger: false, standalone: true }],
    ['an iPad that asks for the mobile site', { ua: OLD_IPAD, touch: 5, finger: true, standalone: false }],
    ['an Android phone, in the browser or installed', { ua: ANDROID, touch: 5, finger: true }],
    ['an Android phone with a mouse', { ua: ANDROID, touch: 5, finger: false }],
    ['an Android tablet', { ua: ANDROID_TABLET, touch: 10, finger: true }],
    ['an Android tablet in Firefox', { ua: FIREFOX_TABLET, touch: 5, finger: true }],
  ])('%s', (_, device) => {
    expect(on(device)).toBe('web')
  })
})

describe('a computer', () => {
  it.each<[string, Device]>([
    ['a Mac in Safari', { ua: SAFARI_ON_MAC }],
    [
      'a Mac in Chrome, or an app installed from it',
      { ua: WINDOWS.replace('Windows NT 10.0; Win64; x64', 'Macintosh') },
    ],
    ['a Mac with a touch monitor beside its mouse', { ua: SAFARI_ON_MAC, touch: 10, finger: false }],
    ['a Mac in a browser that says it stands alone', { ua: SAFARI_ON_MAC, standalone: true }],
    ['a Windows computer', { ua: WINDOWS }],
    ['a Windows laptop with a touch screen', { ua: WINDOWS, touch: 10, finger: false }],
    ['a Windows tablet with no mouse', { ua: WINDOWS, touch: 10, finger: true }],
    ['a Linux computer', { ua: LINUX }],
    ['a Chromebook with a touch screen', { ua: CHROMEBOOK, touch: 10, finger: true }],
    // The two that are wrong on purpose: 7 days is the mistake that keeps nothing it should not.
    ['an Android phone that asks for the desktop site', { ua: LINUX, touch: 5, finger: true }],
    ['an iPad in Safari with a trackpad', { ua: SAFARI_ON_MAC, touch: 5, finger: false, standalone: false }],
    ['a browser that says nothing of itself', { ua: '' }],
  ])('%s', (_, device) => {
    expect(on(device)).toBe('computer')
  })
})

it('reads this browser when it is given none', () => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) })
  expect(surfaceHere()).toBe('computer')
})
