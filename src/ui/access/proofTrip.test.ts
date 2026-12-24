/**
 * The trip that confirms it is the person before they delete their account, as the page keeps it: it starts on the
 * signed-in route with its purpose, comes back to the finish route and never to the redeem, leaves the session and the
 * browser's note of whose it is as they were, and keeps what came of it for the window. Every hand-over is made here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { proofShown, proofWaiting } from './accountDeleting'
import { TRIP_MS, finishTrip, startProof, startSignIn, type TripStores } from './signInFlow'

const json = (
  body: unknown,
  status = 200,
): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const PROVIDER_PAGE = 'https://provider.example/authorize?state=x'
const HANDOVER = 'aB3-handover_made_here'

let fetchMock: ReturnType<typeof vi.fn>
const sent = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>

function serve(finish: () => Promise<Response> = () => Promise.resolve(json({ ok: true }))) {
  fetchMock = vi.fn((url: string) => {
    if (url === '/api/account/sign-ins/start') return Promise.resolve(json({ authorizeUrl: PROVIDER_PAGE }))
    if (url === '/api/auth/start') return Promise.resolve(json({ authorizeUrl: PROVIDER_PAGE }))
    if (url === '/api/account/sign-ins/finish') return finish()
    return Promise.reject(new Error(`unexpected ${url}`))
  })
  vi.stubGlobal('fetch', fetchMock)
}

const stores = (): TripStores => ({ tab: sessionStorage, shared: localStorage })

/** Presses Continue in the window and lets the page go. */
const pressed = (provider: 'apple' | 'google' = 'google') =>
  new Promise<string>((resolve) => void startProof(provider, stores(), resolve))

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  installInstantDigest()
  noteAccountHere('u7')
  proofShown()
  serve()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  proofShown()
})

describe('starting', () => {
  it('asks the signed-in route, with its purpose, and goes where it says', async () => {
    expect(await pressed('apple')).toBe(PROVIDER_PAGE)
    const [start] = sent('/api/account/sign-ins/start')
    expect(bodyOf(start!)).toMatchObject({ provider: 'apple', purpose: 'prove' })
    expect(sent('/api/auth/start')).toHaveLength(0)
  })

  it('a sign-in still starts on the public route, with no purpose', async () => {
    await new Promise<string>((resolve) => void startSignIn('google', stores(), resolve))
    expect(bodyOf(sent('/api/auth/start')[0]!)).not.toHaveProperty('purpose')
  })

  it.each([
    [409, 'failed'],
    [429, 'too-many'],
    [503, 'provider-down'],
    [500, 'keel-error'],
  ])('a refused start (%i) says %s, and keeps no trip', async (status, line) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ code: 'x' }, status))),
    )
    expect(await startProof('google', stores(), () => undefined)).toMatchObject({ line })
    expect(localStorage.getItem('keel:sign-in-trips')).toBeNull()
  })
})

describe('coming back', () => {
  it('a trip kept with a purpose this page does not know is no trip of its, and nothing is sent', async () => {
    const trip = { verifier: 'v'.repeat(43), provider: 'google', startedAt: Date.now(), where: '/', purpose: 'link' }
    sessionStorage.setItem('keel:sign-in', JSON.stringify(trip))
    fetchMock.mockClear()
    expect(await finishTrip(`signed-in=${HANDOVER}`, stores())).toEqual({ problem: null })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(proofWaiting()).toBeNull()
  })

  it('finishes on the account route, keeps the proof for the window, and signs nobody in', async () => {
    await pressed()
    expect(await finishTrip(`signed-in=${HANDOVER}`, stores())).toEqual({ problem: null })
    const [finish] = sent('/api/account/sign-ins/finish')
    expect(bodyOf(finish!)).toMatchObject({ handover: HANDOVER })
    expect(typeof bodyOf(finish!).verifier).toBe('string')
    expect(proofWaiting()).toEqual({ proved: true })
    expect(accountHere()).toBe('u7')
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/redeem')).toBe(false)
  })

  it.each([
    ['sign-in-error=not-first', 'different-account'],
    ['sign-in-error=cancelled', 'cancelled'],
    ['sign-in-error=failed', 'failed'],
    [`signed-in=${'%'.repeat(5)}`, 'failed'],
  ])('with %s, the window says %s and nothing is sent', async (fragment, line) => {
    await pressed()
    fetchMock.mockClear()
    expect(await finishTrip(fragment, stores())).toEqual({ problem: null })
    expect(proofWaiting()).toEqual({ proved: false, problem: { line } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('names the provider that did not answer', async () => {
    await pressed('apple')
    await finishTrip('sign-in-error=unavailable', stores())
    expect(proofWaiting()).toEqual({ proved: false, problem: { line: 'provider-down', provider: 'apple' } })
  })

  it('past ten minutes, says it took too long and sends nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await pressed()
    vi.setSystemTime(Date.now() + TRIP_MS + 1)
    fetchMock.mockClear()
    await finishTrip(`signed-in=${HANDOVER}`, stores())
    expect(proofWaiting()).toEqual({ proved: false, problem: { line: 'too-long' } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [409, 'too-long'],
    [429, 'too-many'],
    [500, 'keel-error'],
    [400, 'failed'],
  ])('a finish answered %i says %s', async (status, line) => {
    serve(() => Promise.resolve(json({ code: 'start_again' }, status)))
    await pressed()
    await finishTrip(`signed-in=${HANDOVER}`, stores())
    expect(proofWaiting()).toEqual({ proved: false, problem: { line } })
  })

  it('a finish that never answers says Keel could not be reached', async () => {
    vi.useFakeTimers()
    serve(() => new Promise<Response>(() => undefined))
    const going = pressed()
    await vi.advanceTimersByTimeAsync(0)
    await going
    const finishing = finishTrip(`signed-in=${HANDOVER}`, stores())
    await vi.advanceTimersByTimeAsync(SIGN_IN_ANSWER_MS)
    await finishing
    expect(proofWaiting()).toEqual({ proved: false, problem: { line: 'unreachable' } })
  })
})
