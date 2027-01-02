// @vitest-environment jsdom
/**
 * The note that this browser asked to leave. The breaking cases are a note that hides the copy of somebody who stays, and
 * one that is dropped while the server may still be ending the session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteAccountHere } from './accountHere'
import { STILL_LEAVING_MS, forgetLeaving, isLeaving, leftAs, settleLeaving } from './leaving'
import { noteLeaving } from './noteLeaving'

const AT = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000
const KEY = 'keel:leaving'

beforeEach(() => noteAccountHere('u7'))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('the note', () => {
  it.each([
    ['the account here', 'u7', 'u7', true],
    ['another account than the one here', 'u7', 'u8', false],
    ['an account once the session was ended', '', 'u7', false],
    ['the old address, which notes no account', null, 'owner@example.com', false],
  ])('for %s', (_, here, account, kept) => {
    noteAccountHere(here)
    void noteLeaving(account, 'removed', AT)
    expect(isLeaving(account)).toBe(kept)
    expect(localStorage.getItem(KEY) !== null).toBe(kept)
  })

  it('names one account only', () => {
    void noteLeaving('u7', 'signed-out', AT)
    expect([isLeaving('u7'), isLeaving('u8'), isLeaving('')]).toEqual([true, false, false])
  })

  it('goes when it is forgotten', () => {
    void noteLeaving('u7', 'removed', AT)
    forgetLeaving()
    expect([isLeaving('u7'), leftAs(AT)]).toEqual([false, null])
  })

  it.each([['nothing'], ['1800000000000'], ['1800000000000 removed']])('that reads "%s" names nobody', (kept) => {
    localStorage.setItem(KEY, kept)
    expect([isLeaving('u7'), isLeaving(''), leftAs(AT)]).toEqual([false, false, null])
  })

  it('of a browser that keeps nothing is not there, and nothing throws', () => {
    const refuse = () => {
      throw new Error('storage is blocked')
    }
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, clear: () => undefined })
    void noteLeaving('u7', 'removed', AT)
    forgetLeaving()
    settleLeaving('u7', AT)
    expect([isLeaving('u7'), leftAs(AT)]).toEqual([false, null])
  })
})

describe('what is said of an account once the server says that nobody is signed in', () => {
  it.each([
    ['deleted a moment ago', 'removed', 'u7', 1000, 'removed'],
    ['deleted just under a day ago', 'removed', 'u7', DAY - 1, 'removed'],
    ['perhaps deleted a day ago, when the session may have run out as well', 'removed', 'u7', DAY, 'signed-out'],
    ['signed out a moment ago', 'signed-out', 'u7', 1000, 'signed-out'],
    ['signed out long ago', 'signed-out', 'u7', 90 * DAY, 'signed-out'],
    ['left, with someone else here since', 'removed', 'u8', 1000, null],
    ['left, and dropped since', 'removed', '', 1000, null],
  ] as const)('%s', (_, how, here, later, said) => {
    void noteLeaving('u7', how, AT)
    noteAccountHere(here)
    expect(leftAs(AT + later)).toBe(said)
  })
})

describe('the server naming someone', () => {
  it.each([
    ['the same person at once, while it may still be ending the session', 'u7', 0, true],
    ['the same person just before it has had its time', 'u7', STILL_LEAVING_MS - 1, true],
    ['the same person after that: they stay', 'u7', STILL_LEAVING_MS, false],
    ['the same person by a clock set back since', 'u7', -STILL_LEAVING_MS, false],
    ['someone else', 'u8', 0, false],
    ['nobody by an account, at the old address', null, 0, false],
  ])('%s', (_, named, later, kept) => {
    void noteLeaving('u7', 'signed-out', AT)
    expect(settleLeaving(named, AT + later)).toBe(!kept)
    expect(isLeaving('u7')).toBe(kept)
  })

  it('clears a note whose time cannot be read', () => {
    localStorage.setItem(KEY, 'x signed-out u7')
    settleLeaving('u7', AT)
    expect(isLeaving('u7')).toBe(false)
  })
})
