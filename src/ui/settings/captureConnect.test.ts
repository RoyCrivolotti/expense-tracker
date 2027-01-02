import { describe, expect, it } from 'vitest'
import type { CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import {
  OPEN_SHORTCUT,
  deviceWord,
  keyLabel,
  openShortcutsWith,
  phoneState,
  readHanded,
  sendingKey,
  sendsWithNewest,
  unanswered,
  type Handed,
} from './captureConnect'

const key = (
  keyId: string,
  lastUsedAt: string | null = null,
): CaptureKeyInfo => ({ keyId, label: 'x', createdAt: '2026-11-03T08:00:00Z', lastUsedAt })
const handed: Handed = { keyId: 'new', replaces: ['old'] }

describe('the links', () => {
  /** The links pressed, each stopped at its click as a browser's check stops them (scripts/stayLocal.mjs). */
  const pressed = (act: () => void) => {
    const links: string[] = []
    const stop = (event: Event) => {
      event.preventDefault()
      links.push((event.target as HTMLAnchorElement).href)
    }
    window.addEventListener('click', stop, true)
    act()
    window.removeEventListener('click', stop, true)
    return links
  }

  it('runs the shortcut by its name and hands it the key as text, by a click that can be stopped', () => {
    expect(pressed(() => openShortcutsWith('made up & value'))).toEqual([
      'shortcuts://run-shortcut?name=Keel%20Capture&input=text&text=made%20up%20%26%20value',
    ])
  })

  it('leaves no link with the key in the page, and the page where it was', () => {
    const before = window.location.href
    const html = document.documentElement.outerHTML
    pressed(() => openShortcutsWith('made-up-value'))
    expect(document.documentElement.outerHTML).toBe(html)
    expect(window.location.href).toBe(before)
  })

  it('opens the same shortcut to add a bank', () => {
    expect(OPEN_SHORTCUT).toBe('shortcuts://open-shortcut?name=Keel%20Capture')
  })
})

describe('how far this phone has got', () => {
  it.each([
    ['nothing was handed over', undefined, [key('new', '2026-11-03T09:00:00Z')], 'none'],
    ['the keys have not been read', handed, null, 'none'],
    ['the key is gone and so is the one before it', handed, [key('other', '2026-11-03T09:00:00Z')], 'none'],
    ['the phone has used neither of its keys', handed, [key('new'), key('old')], 'asked'],
    ['the phone still sends with the one before', handed, [key('new'), key('old', 'x')], 'connected'],
    ['the newest was disconnected, and the one before still sends', handed, [key('old', 'x')], 'connected'],
    ['the phone has used its key', handed, [key('new', '2026-11-03T09:00:00Z')], 'connected'],
  ] as const)('when %s', (_name, given, keys, state) => {
    expect(phoneState(given, keys)).toBe(state)
  })
})

describe('which key this phone sends with', () => {
  const at = (minute: number) => `2026-11-03T09:0${minute}:00Z`
  it.each([
    ['none that was never used', [key('new'), key('old')], undefined, true],
    ['the one before, while the newest has no answer', [key('new'), key('old', at(1))], 'old', true],
    ['the newest, once it was used last', [key('new', at(2)), key('old', at(1))], 'new', false],
    ['the one before, when it was used after the newest', [key('new', at(2)), key('old', at(3))], 'old', false],
    ['never one that was not handed over here', [key('by-hand', at(5)), key('new', at(2))], 'new', false],
  ])('is %s', (_name, keys, keyId, waiting) => {
    expect(sendingKey(handed, keys)?.keyId).toBe(keyId)
    expect(unanswered(handed, keys)).toBe(waiting)
  })
})

describe('whether the phone sends with its newest key', () => {
  const at = (minute: number) => `2026-11-03T09:0${minute}:00Z`
  const heard = { ...handed, firstUse: at(2) }
  it.each([
    ['its first use has not been read', handed, [key('new', at(2))], false],
    ['it has said hello', heard, [key('new', at(2)), key('old', at(1))], false],
    ['it was used after its hello', heard, [key('new', at(3)), key('old', at(1))], true],
    ['the one before was used since', heard, [key('new', at(3)), key('old', at(4))], false],
    ['it is gone', heard, [key('old', at(4))], false],
  ])('when %s', (_name, given, keys, sends) => {
    expect(sendsWithNewest(given, keys)).toBe(sends)
  })
})

describe('what the device and its key are called', () => {
  it.each([
    ['iphone', 'iPhone'],
    ['ipad', 'iPad'],
    ['unknown', 'iPhone'],
  ] as const)('%s is %s', (platform, word) => {
    expect(deviceWord(platform)).toBe(word)
    expect(keyLabel(platform, new Date(2026, 10, 3, 12))).toBe(`${word}, 3 Nov`)
  })
})

describe('what was kept from an earlier visit', () => {
  it('is read back as written, less what is not an id', () => {
    expect(readHanded(JSON.parse(JSON.stringify(handed)))).toEqual(handed)
    expect(readHanded({ keyId: 'new', replaces: ['old', 5, null] })).toEqual(handed)
    expect(readHanded({ ...handed, firstUse: '2026-11-03T09:00:00Z' })).toEqual({
      ...handed,
      firstUse: '2026-11-03T09:00:00Z',
    })
    expect(readHanded({ ...handed, firstUse: 5 })).toEqual(handed)
    expect(readHanded({ ...handed, claimed: 'old' })).toEqual({ ...handed, claimed: 'old' })
    expect(readHanded({ ...handed, claimed: 5 })).toEqual(handed)
  })

  it.each([undefined, null, 'new', {}, { keyId: 5, replaces: [] }, { keyId: 'new' }, { replaces: [] }])(
    'is nothing for %j',
    (raw) => {
      expect(readHanded(raw)).toBeUndefined()
    },
  )
})
