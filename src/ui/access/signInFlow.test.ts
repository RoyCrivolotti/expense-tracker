/**
 * A trip to a provider and back, as the page keeps it: the secret never leaves the page but as its hash, lives ten
 * minutes at most and is used once, a return this page did not start sends nothing, and two tabs each finish their own.
 * Every hand-over and secret is made by the test, at random.
 */
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lastProvider, noteLastProvider } from '#src/data/lastProvider.ts'
import { accountHere, lastSignedIn, mayHoldCopyOf, noteAccountHere } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'
import { endedWhy, noteEndedWhy } from '#src/data/endedWhy.ts'
import { isUnused, noteNamed } from '#src/data/unusedDays.ts'
import { installInstantDigest } from '#src/testing/instantDigest.ts'
import { TRIP_MS, challengeOf, finishTrip, makeVerifier, startSignIn, sweepTrips, type TripStores } from './signInFlow'

/** The storage of one more tab. */
class TabStorage implements Storage {
  private items = new Map<string, string>()
  get length() {
    return this.items.size
  }
  clear() {
    this.items.clear()
  }
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
  setItem(
    key: string,
    value: string,
  ) {
    this.items.set(key, value)
  }
}

const json = (
  body: unknown,
  status = 200,
): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const PROVIDER_PAGE = 'https://provider.example/authorize?state=x'

let fetchMock: ReturnType<typeof vi.fn>
const sent = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>

/** Answers each route as told: the start with the provider's page, the redeem with the person's account. */
function serve(routes: Record<string, () => Promise<Response>> = {}) {
  fetchMock = vi.fn((url: string) => {
    const route = routes[url]
    if (route) return route()
    if (url === '/api/auth/start') return Promise.resolve(json({ authorizeUrl: PROVIDER_PAGE }))
    if (url === '/api/auth/redeem') return Promise.resolve(json({ ok: true, account: 'u7' }))
    return Promise.reject(new Error(`unexpected ${url}`))
  })
  vi.stubGlobal('fetch', fetchMock)
}

const tabOf = (): TripStores => ({ tab: new TabStorage(), shared: localStorage })

/** Presses `provider`'s button in `stores`' tab and lets the page go: resolves with where it went. */
async function pressed(
  stores: TripStores,
  provider: 'apple' | 'google' = 'google',
): Promise<string> {
  const went = new Promise<string>((resolve) => void startSignIn(provider, stores, resolve))
  return went
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  serve()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

describe('the secret', () => {
  it('is 32 bytes from the platform’s random source, different each time, in base64url', () => {
    const random = vi.spyOn(crypto, 'getRandomValues')
    const one = makeVerifier()
    const two = makeVerifier()
    expect(random).toHaveBeenCalledTimes(2)
    expect(one).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(two).not.toBe(one)
    random.mockRestore()
  })

  it('reaches the server only as its SHA-256', async () => {
    const verifier = makeVerifier()
    expect(await challengeOf(verifier)).toBe(createHash('sha256').update(verifier).digest('base64url'))
  })
})

describe('starting', () => {
  it('sends the provider, the hash and the surface, keeps the secret, and goes to the provider', async () => {
    const stores = tabOf()
    expect(await pressed(stores, 'apple')).toBe(PROVIDER_PAGE)
    const [call] = sent('/api/auth/start')
    const body = bodyOf(call!)
    expect(Object.keys(body).sort()).toEqual(['challenge', 'provider', 'surface'])
    expect(body).toMatchObject({ provider: 'apple', surface: 'computer' })
    const kept = JSON.parse(stores.tab.getItem('keel:sign-in')!) as { verifier: string }
    expect(body.challenge).toBe(await challengeOf(kept.verifier))
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(kept.verifier)
  })

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Load failed')), { line: 'unreachable' }],
    ['too many starts', () => Promise.resolve(json({ error: 'slow down' }, 429)), { line: 'too-many' }],
    [
      'a provider not set up',
      () => Promise.resolve(json({ error: 'not set' }, 503)),
      { line: 'provider-down', provider: 'google' },
    ],
    ['an error', () => Promise.resolve(json({ error: 'boom' }, 500)), { line: 'keel-error' }],
    ['a refusal', () => Promise.resolve(json({ error: 'no' }, 400)), { line: 'keel-error' }],
    ['no address', () => Promise.resolve(json({})), { line: 'keel-error' }],
    [
      'an address that is no web page',
      () => Promise.resolve(json({ authorizeUrl: 'javascript:void 0' })),
      { line: 'keel-error' },
    ],
  ])('that fails with %s leaves the person on the screen, with nothing kept', async (_, answer, problem) => {
    serve({ '/api/auth/start': answer })
    const stores = tabOf()
    const go = vi.fn()
    expect(await startSignIn('google', stores, go)).toEqual(problem)
    expect(go).not.toHaveBeenCalled()
    expect(stores.tab.getItem('keel:sign-in')).toBeNull()
    expect(localStorage.getItem('keel:sign-in-trips')).toBeNull()
  })
})

describe('coming back', () => {
  it('redeems the hand-over with the secret once, then keeps nothing of the trip', async () => {
    const stores = tabOf()
    await pressed(stores)
    const kept = JSON.parse(stores.tab.getItem('keel:sign-in')!) as { verifier: string }
    const handover = makeVerifier()
    expect(await finishTrip(`signed-in=${handover}`, stores)).toEqual({ problem: null })
    expect(sent('/api/auth/redeem').map(bodyOf)).toEqual([{ handover, verifier: kept.verifier, pushDevices: [] }])
    expect(stores.tab.getItem('keel:sign-in')).toBeNull()
    expect(localStorage.getItem('keel:sign-in-trips')).toBeNull()

    // The same return again, as from the history: there is no trip, so nothing is sent.
    expect(await finishTrip(`signed-in=${handover}`, stores)).toEqual({ problem: null })
    expect(sent('/api/auth/redeem')).toHaveLength(1)
  })

  it('names the push device this browser remembers, also when trying again after an answer that was lost', async () => {
    const device = crypto.randomUUID()
    localStorage.setItem('expense:push-device:u7', device)
    noteAccountHere('u7')
    serve({ '/api/auth/redeem': () => Promise.reject(new TypeError('Load failed')) })
    for (const problem of [{ line: 'unfinished' }, null]) {
      const stores = tabOf()
      await pressed(stores)
      expect(await finishTrip(`signed-in=${makeVerifier()}`, stores)).toEqual({ problem })
      expect(sent('/api/auth/redeem').map(bodyOf)).toMatchObject([{ pushDevices: [device] }])
      serve()
    }
  })

  it('from two tabs that each started one, finishes both, each with its own secret', async () => {
    const first = tabOf()
    const second = tabOf()
    await pressed(first)
    await pressed(second, 'apple')
    const secretOf = (stores: TripStores) =>
      (JSON.parse(stores.tab.getItem('keel:sign-in')!) as { verifier: string }).verifier
    const firstSecret = secretOf(first)
    const secondSecret = secretOf(second)
    await finishTrip(`signed-in=${makeVerifier()}`, second)
    await finishTrip(`signed-in=${makeVerifier()}`, first)
    expect(sent('/api/auth/redeem').map((call) => bodyOf(call).verifier)).toEqual([secondSecret, firstSecret])
    expect(localStorage.getItem('keel:sign-in-trips')).toBeNull()
  })

  it('in a new tab of an installed app, finishes the trip the browser keeps', async () => {
    const started = tabOf()
    await pressed(started)
    const secret = (JSON.parse(started.tab.getItem('keel:sign-in')!) as { verifier: string }).verifier
    expect(await finishTrip(`signed-in=${makeVerifier()}`, tabOf())).toEqual({ problem: null })
    expect(sent('/api/auth/redeem').map((call) => bodyOf(call).verifier)).toEqual([secret])
  })

  it('ignores a hand-over this browser started no trip for, and sends nothing', async () => {
    expect(await finishTrip(`signed-in=${makeVerifier()}`, tabOf())).toEqual({ problem: null })
    expect(await finishTrip('sign-in-error=needs-help', tabOf())).toEqual({ problem: null })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(accountHere()).toBeNull()
  })

  it('sends nothing for a hand-over that is not one', async () => {
    const stores = tabOf()
    await pressed(stores)
    expect(await finishTrip('signed-in=%E0%A4%A', stores)).toEqual({ problem: { line: 'failed' } })
    expect(sent('/api/auth/redeem')).toHaveLength(0)
  })

  it('names the account before anything asks who is signed in, and forgets why the last session ended', async () => {
    noteAccountHere('u1')
    noteEndedWhy('everywhere')
    const stores = tabOf()
    await pressed(stores, 'apple')
    await finishTrip(`signed-in=${makeVerifier()}`, stores)
    expect(accountHere()).toBe('u7')
    expect(endedWhy()).toBeNull()
    expect(lastProvider(stores.shared)).toBe('apple')
  })

  it('remembers the button only when there is a ledger behind it, and leaves the one from before', async () => {
    const stores = tabOf()
    noteLastProvider('google', stores.shared)
    for (const [isNew, remembered] of [
      [true, 'google'],
      [false, 'apple'],
    ] as const) {
      serve({ '/api/auth/redeem': () => Promise.resolve(json({ ok: true, account: 'u7', isNew })) })
      await pressed(stores, 'apple')
      await finishTrip(`signed-in=${makeVerifier()}`, stores)
      expect(lastProvider(stores.shared)).toBe(remembered)
    }
  })

  it('starts the days of a computer again for whoever signs in, before the status has said how many there are', async () => {
    noteAccountHere('u7')
    noteNamed('u7', 7, Date.now() - 30 * 24 * 60 * 60 * 1000)
    expect(isUnused('u7')).toBe(true)
    const stores = tabOf()
    await pressed(stores)
    await finishTrip(`signed-in=${makeVerifier()}`, stores)
    expect(isUnused('u7')).toBe(false)
  })

  it('writes the empty note when the server does not name the account', async () => {
    noteAccountHere('u1')
    serve({ '/api/auth/redeem': () => Promise.resolve(json({ ok: true })) })
    const stores = tabOf()
    await pressed(stores)
    await finishTrip(`signed-in=${makeVerifier()}`, stores)
    expect(accountHere()).toBe('')
  })

  it('goes back where the person was, without a new entry in the history', async () => {
    window.history.replaceState(null, '', '/transactions?month=2026-11')
    const stores = tabOf()
    await pressed(stores)
    window.history.replaceState(null, '', '/')
    const length = window.history.length
    await finishTrip(`signed-in=${makeVerifier()}`, stores)
    expect(`${window.location.pathname}${window.location.search}`).toBe('/transactions?month=2026-11')
    expect(window.history.length).toBe(length)
    window.history.replaceState(null, '', '/')
  })

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Load failed')), 'unfinished', ''],
    ['a refusal', () => Promise.resolve(json({ error: 'spent' }, 401)), 'failed', 'u1'],
    ['an error', () => Promise.resolve(json({ error: 'boom' }, 500)), 'keel-error', 'u1'],
  ])('that the redeem meets with %s says so', async (_, answer, line, note) => {
    noteAccountHere('u1')
    serve({ '/api/auth/redeem': answer })
    const stores = tabOf()
    await pressed(stores)
    expect(await finishTrip(`signed-in=${makeVerifier()}`, stores)).toEqual({ problem: { line } })
    // With no answer the session may have been made, so whose it is is not known; a refusal changed nothing.
    expect(accountHere()).toBe(note)
    expect(lastProvider(stores.shared)).toBeNull()
  })

  it.each([
    ['cancelled', { line: 'cancelled' }],
    ['unavailable', { line: 'provider-down', provider: 'apple' }],
    ['different-account', { line: 'different-account' }],
    ['needs-help', { line: 'needs-help' }],
    ['failed', { line: 'failed' }],
    ['not-first', { line: 'failed' }],
    ['something-new', { line: 'failed' }],
  ])('with the error %s, says what it means and sends nothing', async (why, problem) => {
    const stores = tabOf()
    await pressed(stores, 'apple')
    fetchMock.mockClear()
    expect(await finishTrip(`sign-in-error=${why}`, stores)).toEqual({ problem })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(stores.tab.getItem('keel:sign-in')).toBeNull()
  })
})

describe('a server that takes a request and says nothing', () => {
  /** Holds `path` until the test answers it, and records whether the page ended the request. */
  function held(path: string) {
    let answer = (_res: Response) => undefined as void
    const waiting = new Promise<Response>((resolve) => (answer = resolve))
    serve({ [path]: () => waiting })
    const ended = () => (sent(path)[0]![1] as RequestInit).signal!.aborted
    return { answer: (res: Response) => answer(res), ended }
  }
  installInstantDigest()
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

  it('to a start leaves the person on the screen once the limit passes, and is not followed when it answers', async () => {
    const start = held('/api/auth/start')
    const stores = tabOf()
    const go = vi.fn()
    const told = vi.fn()
    void startSignIn('google', stores, go).then(told)
    await vi.advanceTimersByTimeAsync(SIGN_IN_ANSWER_MS - 1)
    expect(told).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(told).toHaveBeenCalledWith({ line: 'unreachable' })
    expect(start.ended()).toBe(true)
    expect(stores.tab.getItem('keel:sign-in')).toBeNull()
    start.answer(json({ authorizeUrl: PROVIDER_PAGE }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(go).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing', (redeem: ReturnType<typeof held>) => void redeem],
    [
      'its headers and no more',
      (redeem: ReturnType<typeof held>) => redeem.answer(new Response(new ReadableStream(), { status: 200 })),
    ],
  ])('to a redeem but %s says it did not finish, and leaves nobody named', async (_, begin) => {
    noteAccountHere('u1')
    const redeem = held('/api/auth/redeem')
    const stores = tabOf()
    await pressed(stores)
    const outcome = finishTrip(`signed-in=${makeVerifier()}`, stores)
    await vi.advanceTimersByTimeAsync(0)
    begin(redeem)
    await vi.advanceTimersByTimeAsync(SIGN_IN_ANSWER_MS)
    expect(await outcome).toEqual({ problem: { line: 'unfinished' } })
    expect(redeem.ended()).toBe(true)
    expect(accountHere()).toBe('')
    redeem.answer(json({ ok: true, account: 'u7' }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(accountHere()).toBe('')
    expect(lastProvider(stores.shared)).toBeNull()
  })
})

describe('ten minutes', () => {
  it('is as long as a secret is kept, and a return after it says it took too long and sends nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const stores = tabOf()
    await pressed(stores)
    vi.setSystemTime(Date.now() + TRIP_MS + 1)
    sweepTrips(stores)
    expect((JSON.parse(stores.tab.getItem('keel:sign-in')!) as { verifier: string }).verifier).toBe('')
    expect(localStorage.getItem('keel:sign-in-trips')).toBeNull()
    fetchMock.mockClear()
    expect(await finishTrip(`signed-in=${makeVerifier()}`, stores)).toEqual({ problem: { line: 'too-long' } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes a failure that came back after them one that took too long', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const stores = tabOf()
    await pressed(stores)
    vi.setSystemTime(Date.now() + TRIP_MS + 1)
    expect(await finishTrip('sign-in-error=failed', stores)).toEqual({ problem: { line: 'too-long' } })
  })

  it('keeps a trip just inside them', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const stores = tabOf()
    await pressed(stores)
    vi.setSystemTime(Date.now() + TRIP_MS - 1000)
    sweepTrips(stores)
    expect(await finishTrip(`signed-in=${makeVerifier()}`, stores)).toEqual({ problem: null })
    expect(sent('/api/auth/redeem')).toHaveLength(1)
  })
})

describe('until a redeem has ended', () => {
  const back = async (redeem: () => Promise<Response>) => {
    noteAccountHere('u1')
    serve({ '/api/auth/redeem': redeem })
    const stores = tabOf()
    await pressed(stores)
    return finishTrip(`signed-in=${makeVerifier()}`, stores)
  }

  it('the copy of the person before may not be opened, since the cookie may be the next person’s', async () => {
    let during: boolean | null = null
    await back(() => {
      during = mayHoldCopyOf('u1')
      return Promise.resolve(json({ ok: true, account: 'u1' }))
    })
    expect(during).toBe(false)
    expect(mayHoldCopyOf('u1')).toBe(true)
  })

  it('the other tabs are told of one that worked, the same person’s too', async () => {
    await back(() => Promise.resolve(json({ ok: true, account: 'u1' })))
    expect(lastSignedIn()).not.toBeNull()
  })

  it('and of one that was refused nothing is left', async () => {
    await back(() => Promise.resolve(json({}, 401)))
    expect(lastSignedIn()).toBeNull()
    expect(accountHere()).toBe('u1')
    expect(mayHoldCopyOf('u1')).toBe(true)
  })
})
