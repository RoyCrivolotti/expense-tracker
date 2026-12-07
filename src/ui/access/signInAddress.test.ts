import { afterEach, describe, expect, it, vi } from 'vitest'
import { SIGN_IN_PARAM, isSignInNavigation } from '#src/sw/shellNavigation.ts'
import { forgetSignInMark, goSignIn } from './signInAddress'

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

/** Where `goSignIn` went, with the page at `from`. */
function went(
  from: string,
  to?: string,
): URL {
  window.history.replaceState(null, '', from)
  const assign = vi.fn()
  vi.stubGlobal('location', { href: window.location.href, assign })
  goSignIn(to)
  expect(assign).toHaveBeenCalledOnce()
  return new URL(String(assign.mock.calls[0]![0]))
}

describe('going to sign in', () => {
  it.each(['/', '/settings?tab=data', '/goals#plan'])('stays at %s, with the mark the worker reads', (from) => {
    const address = went(from)
    expect(isSignInNavigation({ request: { mode: 'navigate' }, url: address })).toBe(true)
    address.searchParams.delete(SIGN_IN_PARAM)
    expect(`${address.pathname}${address.search}${address.hash}`).toBe(from)
  })

  it('goes where it is told when that is not where the person is', () => {
    const address = went('/settings?tab=data', '/')
    expect(address.pathname).toBe('/')
    expect([...address.searchParams.keys()]).toEqual([SIGN_IN_PARAM])
  })
})

describe('the mark on the address the app is opened at', () => {
  it.each([
    [`/?${SIGN_IN_PARAM}=1`, '/'],
    [`/settings?tab=data&${SIGN_IN_PARAM}=1`, '/settings?tab=data'],
    [`/goals?${SIGN_IN_PARAM}=1#plan`, '/goals#plan'],
  ])('is taken off %s, in the same entry of the history', (opened, clean) => {
    window.history.replaceState({ kept: true }, '', opened)
    const entries = window.history.length
    forgetSignInMark()
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(clean)
    expect(window.history.length).toBe(entries)
    expect(window.history.state).toEqual({ kept: true })
  })

  it('leaves an address without it alone', () => {
    window.history.replaceState(null, '', '/settings?tab=data')
    const replace = vi.spyOn(window.history, 'replaceState')
    forgetSignInMark()
    expect(replace).not.toHaveBeenCalled()
    replace.mockRestore()
  })
})
