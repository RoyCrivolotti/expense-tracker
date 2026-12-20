/**
 * Signing in from the iPhone app: the page starts the trip as the app's, the provider's page opens in the app's sheet and
 * not in the web view, and what comes back is finished by the page loaded anew, with the secret only the page holds. The
 * app is a handler made here, and every hand-over and secret is made by the test, at random.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountHere, noteAccountHere } from '#src/data/accountHere.ts'
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { arrivalShown, signInArrived, takeSignInArrival } from './signInArrival'
import { challengeOf, makeVerifier, startSignIn } from './signInFlow'

const ADDRESS = 'https://provider.example/authorize?state=x'

const json = (
  body: unknown,
  status = 200,
): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>
const bodies = (path: string) =>
  fetchMock.mock.calls
    .filter(([url]) => url === path)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, string>)

let posted: Record<string, unknown>[]
/** The app, whose sheet comes back with `came`. */
function installApp(came: () => unknown) {
  posted = []
  const postMessage = (message: Record<string, unknown>) => {
    posted.push(message)
    return Promise.resolve(message.op === 'hello' ? { ok: true, version: 1 } : came())
  }
  vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
}

/** Presses Google's button: where the web view then went, or what went wrong. */
async function press() {
  const go = vi.fn()
  const wentTo = new Promise<string>((resolve) => go.mockImplementation(resolve))
  const ended = await Promise.race([startSignIn('google', undefined, go), wentTo])
  return { ended, go }
}

/** The page loaded anew where the web view went, as the app's first lines do it. */
function loadAgain() {
  arrivalShown()
  takeSignInArrival()
  return signInArrived()
}

const secretKept = () =>
  (JSON.parse(sessionStorage.getItem('keel:sign-in') ?? '{}') as { verifier?: string }).verifier ?? null
const everythingKept = () => JSON.stringify([{ ...sessionStorage }, { ...localStorage }])

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/goals?tab=plan')
  fetchMock = vi.fn((url: string) =>
    Promise.resolve(json(url === '/api/auth/start' ? { authorizeUrl: ADDRESS } : { ok: true, account: 'u7' })),
  )
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  arrivalShown()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})
installInstantDigest()

describe('a sign-in in the iPhone app', () => {
  it('is started as the app’s, opens in the sheet, and is finished once by the page loaded again', async () => {
    const handover = makeVerifier()
    installApp(() => ({ ok: true, outcome: 'returned', handover }))
    const { ended } = await press()
    expect(bodies('/api/auth/start')).toMatchObject([{ provider: 'google', surface: 'ios' }])
    expect(posted).toEqual([{ op: 'hello' }, { op: 'signIn', authorizeUrl: ADDRESS }])
    expect(ended).toBe(`${window.location.origin}/goals?tab=plan`)
    expect(bodies('/api/auth/redeem')).toEqual([])

    const verifier = secretKept() ?? ''
    expect(bodies('/api/auth/start')[0]?.challenge).toBe(await challengeOf(verifier))
    expect(JSON.stringify(posted)).not.toContain(verifier)
    expect(window.location.href).not.toContain(handover)

    expect(await loadAgain()).toEqual({ problem: null })
    expect(bodies('/api/auth/redeem')).toEqual([{ handover, verifier, pushDevices: [] }])
    expect(accountHere()).toBe('u7')
    expect(`${window.location.pathname}${window.location.search}`).toBe('/goals?tab=plan')
    expect(everythingKept()).not.toContain(handover)
    expect(everythingKept()).not.toContain(verifier)
    expect(loadAgain()).toBeNull()
  })

  it('never takes the web view to another site, whatever the path the person is at looks like', async () => {
    window.history.replaceState(null, '', `${window.location.origin}//evil.example/x`)
    installApp(() => ({ ok: true, outcome: 'returned', handover: makeVerifier() }))
    const { ended } = await press()
    expect(new URL(ended as string).origin).toBe(window.location.origin)
  })

  it('finishes nothing once somebody else has signed in to the app meanwhile', async () => {
    noteAccountHere('u1')
    installApp(() => ({ ok: true, outcome: 'returned', handover: makeVerifier() }))
    await press()
    noteAccountHere('u2')
    expect(loadAgain()).toBeNull()
    expect(bodies('/api/auth/redeem')).toEqual([])
  })

  it.each([
    ['closes the sheet', { ok: true, outcome: 'cancelled' }, { line: 'cancelled' }],
    ['cancels at the provider', { ok: true, outcome: 'refused', why: 'cancelled' }, { line: 'cancelled' }],
    [
      'finds the provider down',
      { ok: true, outcome: 'refused', why: 'unavailable' },
      { line: 'provider-down', provider: 'google' },
    ],
    ['is told which account', { ok: true, outcome: 'refused', why: 'needs-help' }, { line: 'needs-help' }],
    ['is told a word the page does not know', { ok: true, outcome: 'refused', why: '<b>' }, { line: 'failed' }],
    ['has an app that cannot', { ok: false, error: 'unknown-op' }, { line: 'failed' }],
  ])('where the person %s says so on the screen, with nothing kept', async (_, came, problem) => {
    installApp(() => came)
    const { ended, go } = await press()
    expect(ended).toEqual(problem)
    expect(go).not.toHaveBeenCalled()
    expect(sessionStorage.length + localStorage.length).toBe(0)
  })

  it('opens no sheet when the server will not start one', async () => {
    installApp(() => ({ ok: true, outcome: 'cancelled' }))
    fetchMock = vi.fn(() => Promise.resolve(json({ error: 'not set' }, 503)))
    vi.stubGlobal('fetch', fetchMock)
    expect((await press()).ended).toEqual({ line: 'provider-down', provider: 'google' })
    expect(posted).toEqual([{ op: 'hello' }])
  })

  it.each<[string, () => unknown]>([
    ['speaks another version', () => Promise.resolve({ ok: true, version: 2 })],
    ['says nothing in time', () => new Promise(() => undefined)],
    ['fails', () => Promise.reject(new Error('gone'))],
  ])('where the app %s starts no trip and goes nowhere, since no other site opens there', async (_, postMessage) => {
    vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage } } })
    const { ended, go } = await press()
    expect(ended).toEqual({ line: 'failed' })
    expect(go).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sessionStorage.length + localStorage.length).toBe(0)
  })
})
