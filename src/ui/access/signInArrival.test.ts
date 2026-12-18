import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { arrivalShown, signInArrived, takeSignInArrival } from './signInArrival'
import { makeVerifier } from './signInFlow'

const origin = 'https://keel.example'
const address = (hash: string) => ({ hash, origin, pathname: '/transactions', search: '?month=2026-11' })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  fetchMock = vi.fn(() => Promise.reject(new Error('nothing is sent')))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  arrivalShown()
  vi.unstubAllGlobals()
})

describe('a return from the provider', () => {
  it.each(['signed-in', 'sign-in-error'])(
    '#%s leaves the address and the history before anything is sent',
    async (kind) => {
      const value = kind === 'signed-in' ? makeVerifier() : 'cancelled'
      const history = { state: { kept: true }, replaceState: vi.fn() }
      takeSignInArrival(address(`#${kind}=${value}`), history)
      expect(history.replaceState).toHaveBeenCalledWith({ kept: true }, '', `${origin}/transactions?month=2026-11`)
      expect(fetchMock).not.toHaveBeenCalled()
      // This browser started no trip, so the return is ignored and nothing is ever sent.
      expect(await signInArrived()).toEqual({ problem: null })
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('is said once: a page loaded again later finds no return', () => {
    takeSignInArrival(address('#sign-in-error=cancelled'), { state: null, replaceState: vi.fn() })
    expect(signInArrived()).not.toBeNull()
    arrivalShown()
    expect(signInArrived()).toBeNull()
  })

  it('at a path that reads like another site leaves the address on this one', () => {
    const replaceState = vi.fn()
    const where = { hash: '#sign-in-error=failed', origin, pathname: '//evil.example/', search: '' }
    takeSignInArrival(where, { state: null, replaceState })
    expect(new URL(replaceState.mock.calls[0]![2] as string, origin).origin).toBe(origin)
  })

  it.each([
    ['this browser started it', true, { problem: { line: 'unfinished' } }],
    ['it did not', false, { problem: null }],
  ])('whose code does not load still ends, and says so when %s', async (_, started, outcome) => {
    vi.resetModules()
    vi.doMock('./signInFlow', () => {
      throw new Error('the file did not load')
    })
    if (started) localStorage.setItem('keel:sign-in-trips', '[]')
    const fresh = await import('./signInArrival')
    fresh.takeSignInArrival(address(`#signed-in=${makeVerifier()}`), { state: null, replaceState: vi.fn() })
    expect(await fresh.signInArrived()).toEqual(outcome)
    vi.doUnmock('./signInFlow')
  })

  it('leaves any other address alone', () => {
    const history = { state: null, replaceState: vi.fn() }
    takeSignInArrival(address('#settings'), history)
    takeSignInArrival(address(''), history)
    expect(history.replaceState).not.toHaveBeenCalled()
    expect(signInArrived()).toBeNull()
  })
})

describe('a trip left over from an earlier start', () => {
  it('loses its secret after ten minutes, at the next start', async () => {
    const old = { verifier: makeVerifier(), provider: 'google', startedAt: Date.now() - 11 * 60 * 1000, where: '/' }
    localStorage.setItem('keel:sign-in-trips', JSON.stringify([old]))
    takeSignInArrival(address(''), { state: null, replaceState: vi.fn() })
    await vi.waitFor(() => expect(localStorage.getItem('keel:sign-in-trips')).toBeNull())
  })
})
