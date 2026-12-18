// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountHere,
  hasChangedHands,
  isAccountHere,
  lastSignedIn,
  mayHoldCopyOf,
  noteAccountHere,
  noteSignInOver,
  noteSigningIn,
  openPageFor,
  settleSigningIn,
  signInLeft,
} from './accountHere'
import { SIGN_IN_ANSWER_MS } from './answerLimits'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  openPageFor(null)
  vi.restoreAllMocks()
})

describe('the account this browser is signed in to', () => {
  it('is nobody’s at the old address, where everything kept may be opened as before', () => {
    noteAccountHere(null)
    expect(accountHere()).toBeNull()
    expect(localStorage).toHaveLength(0)
    expect(isAccountHere('owner@example.com')).toBe(true)
  })

  it('keeps what is another account’s from being opened or saved', () => {
    noteAccountHere('u1041')
    expect(isAccountHere('u1041')).toBe(true)
    expect(isAccountHere('u1042')).toBe(false)
  })

  it('is no account at all once the session was ended', () => {
    noteAccountHere('u1041')
    noteAccountHere('')
    expect(accountHere()).toBe('')
    expect(isAccountHere('u1041')).toBe(false)
  })

  it('is forgotten by an answer of the old address, on a host taken off the app’s own sign-in', () => {
    noteAccountHere('u1041')
    noteAccountHere(null)
    expect(isAccountHere('owner@example.com')).toBe(true)
  })

  it('stops nothing in a browser that refuses storage', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const)
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked')
      })
    noteAccountHere('u1041')
    noteAccountHere(null)
    expect(isAccountHere('u1042')).toBe(true)
  })
})

describe('while someone is being signed in', () => {
  it('no copy is opened or saved, and an open page sends nothing, since the cookie may be the next person’s', () => {
    noteAccountHere('u1041')
    openPageFor('u1041')
    noteSigningIn()
    expect(mayHoldCopyOf('u1041')).toBe(false)
    expect(hasChangedHands()).toBe(true)
    expect(isAccountHere('u1041')).toBe(true)
  })

  it('is over as soon as the note names someone else, even where the page that did it went no further', () => {
    noteAccountHere('u1041')
    noteSigningIn()
    noteAccountHere('u1042')
    expect(mayHoldCopyOf('u1042')).toBe(true)
    expect(mayHoldCopyOf('u1041')).toBe(false)
  })

  it('is over when it did not work, and only one that worked is told to the other tabs', () => {
    noteAccountHere('u1041')
    noteSigningIn()
    noteSignInOver(false)
    expect(mayHoldCopyOf('u1041')).toBe(true)
    expect(lastSignedIn()).toBeNull()
    noteSignInOver(true)
    expect(lastSignedIn()).not.toBeNull()
  })

  it('is settled by the server’s word in the tab that left it unfinished', () => {
    noteAccountHere('u1041')
    noteSigningIn()
    settleSigningIn(true)
    expect(mayHoldCopyOf('u1041')).toBe(true)
    // The tab that did it cannot tell the others any more.
    expect(lastSignedIn()).not.toBeNull()
  })

  it('but not in another tab, until the one that does it has had its time', () => {
    noteAccountHere('u1041')
    noteSigningIn(1_000)
    sessionStorage.clear()
    expect(signInLeft(1_000)).toBe(SIGN_IN_ANSWER_MS + 1)
    settleSigningIn(true, 1_000 + SIGN_IN_ANSWER_MS)
    expect(mayHoldCopyOf('u1041')).toBe(false)
    settleSigningIn(false, 1_001 + SIGN_IN_ANSWER_MS)
    expect(mayHoldCopyOf('u1041')).toBe(true)
    expect(lastSignedIn()).toBeNull()
    expect(signInLeft()).toBeNull()
  })

  it('stops nothing in a browser that refuses storage', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const)
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked')
      })
    noteSigningIn()
    noteSignInOver(true)
    settleSigningIn(true)
    expect(signInLeft()).toBeNull()
    expect(lastSignedIn()).toBeNull()
    expect(mayHoldCopyOf('u1041')).toBe(true)
  })
})
