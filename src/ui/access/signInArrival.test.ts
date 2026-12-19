import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { NOT_LOADED, arrivalShown, signInArrived, takeSignInArrival } from './signInArrival'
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

  it('is read before it leaves the page’s own address, which changes as soon as it does', async () => {
    window.history.replaceState(null, '', '/transactions#sign-in-error=cancelled')
    const trip = { verifier: makeVerifier(), provider: 'google', startedAt: Date.now(), where: '/transactions' }
    sessionStorage.setItem('keel:sign-in', JSON.stringify(trip))
    takeSignInArrival()
    expect(window.location.hash).toBe('')
    expect(await signInArrived()).toEqual({ problem: { line: 'cancelled' } })
  })

  it('leaves any other address alone', () => {
    const history = { state: null, replaceState: vi.fn() }
    takeSignInArrival(address('#settings'), history)
    takeSignInArrival(address(''), history)
    expect(history.replaceState).not.toHaveBeenCalled()
    expect(signInArrived()).toBeNull()
  })
})

describe('a return whose code does not load', () => {
  const KEPT = 'keel:sign-in-return'
  const nowhere = () => ({ state: null, replaceState: vi.fn() })
  const handover = `#signed-in=${makeVerifier()}`
  const started = () => {
    const trip = { verifier: makeVerifier(), provider: 'google', startedAt: Date.now(), where: '/' }
    localStorage.setItem('keel:sign-in-trips', JSON.stringify([trip]))
  }
  /** The app in a page of its own, in which the code for a sign-in fails. */
  async function pageWithout() {
    vi.resetModules()
    vi.doMock('./signInFlow', () => {
      throw new Error('the file did not load')
    })
    return import('./signInArrival')
  }
  afterEach(() => vi.doUnmock('./signInFlow'))

  it('is said, and kept for the next page, which finishes it', async () => {
    started()
    const without = await pageWithout()
    without.takeSignInArrival(address(handover), nowhere())
    expect(await without.signInArrived()).toBe(NOT_LOADED)
    vi.doUnmock('./signInFlow')

    const history = nowhere()
    takeSignInArrival(address(''), history)
    expect(sessionStorage.getItem(KEPT)).toBeNull()
    expect(history.replaceState).not.toHaveBeenCalled()
    // The server does not answer here; that it was asked is what shows the trip was finished.
    expect(await signInArrived()).toEqual({ problem: { line: 'unfinished' } })
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/redeem', expect.anything())
  })

  it('is dropped when somebody else has signed in to this browser since', async () => {
    started()
    const without = await pageWithout()
    without.takeSignInArrival(address(handover), nowhere())
    await without.signInArrived()
    noteAccountHere('u2')
    takeSignInArrival(address(''), nowhere())
    expect(signInArrived()).toBeNull()
    expect(sessionStorage.getItem(KEPT)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives way to a newer return in the address', async () => {
    sessionStorage.setItem(KEPT, JSON.stringify({ fragment: handover.slice(1), account: null }))
    started()
    takeSignInArrival(address('#sign-in-error=cancelled'), nowhere())
    expect(await signInArrived()).toEqual({ problem: { line: 'cancelled' } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('that this browser started no trip for says nothing and keeps nothing', async () => {
    const without = await pageWithout()
    without.takeSignInArrival(address(handover), nowhere())
    expect(await without.signInArrived()).toEqual({ problem: null })
    expect(sessionStorage.getItem(KEPT)).toBeNull()
  })

  it('that breaks while it is finished is said, and does not leave the person waiting', async () => {
    vi.resetModules()
    vi.doMock('./signInFlow', () => ({ finishTrip: () => Promise.reject(new Error('broken')) }))
    started()
    const breaking = await import('./signInArrival')
    breaking.takeSignInArrival(address(handover), nowhere())
    expect(await breaking.signInArrived()).toEqual({ problem: { line: 'unfinished' } })
  })

  it('is not finished by code that comes after the person was told', async () => {
    vi.useFakeTimers()
    let come: () => void = () => undefined
    const finishTrip = vi.fn()
    vi.resetModules()
    vi.doMock('#src/boot/loadPart.ts', () => ({
      loadPart: () => new Promise((resolve) => (come = () => resolve({ finishTrip }))),
    }))
    started()
    const late = await import('./signInArrival')
    late.takeSignInArrival(address(handover), nowhere())
    await vi.advanceTimersByTimeAsync(SIGN_IN_ANSWER_MS)
    expect(await late.signInArrived()).toBe(NOT_LOADED)
    come()
    await vi.advanceTimersByTimeAsync(0)
    expect(finishTrip).not.toHaveBeenCalled()
    vi.doUnmock('#src/boot/loadPart.ts')
    vi.useRealTimers()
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
