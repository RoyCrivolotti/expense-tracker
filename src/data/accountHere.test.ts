// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, isAccountHere, noteAccountHere } from './accountHere'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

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
