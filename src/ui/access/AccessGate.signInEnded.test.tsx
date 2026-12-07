/**
 * A sign-in that has ended, on a network that works. Access answers the access check with a redirect to its sign-in
 * page, which the app can tell from no answer at all. The saved copy opens as it does with no network, a floating
 * notice says the sign-in has ended and offers the way back in, and nothing is taken off the device: it is no refusal.
 * The notice is there for that answer alone, and goes when the server names the person or stops answering.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { isSignInNavigation } from '#src/sw/shellNavigation.ts'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import { appSource } from '#src/testing/appSource.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { type FakeIndexedDb, installFakeIndexedDb } from '#src/testing/fakeIndexedDb.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { ToastProvider } from '../hooks/ToastProvider'
import { AccessGate } from './AccessGate'
import { SIGN_IN_AGAIN, SIGN_IN_ENDED } from './signInEnded'

const ALICE = 'alice@example.com'
const base = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })
const newest = sortedMonths(base.transactions.map((t) => t.budgetMonth)).at(-1)!
const MARK = 'Only in Alice’s ledger'
const alices = {
  ...base,
  transactions: [
    ...base.transactions,
    makeTransaction({ id: 900_001, date: `${newest}-28`, budgetMonth: newest, description: MARK, amountCents: 1234 }),
  ],
}
const [ENDED, SAVED] = SIGN_IN_ENDED.split('\n') as [string, string]

let idb: FakeIndexedDb
/** What the server says of the person, each time it is asked. */
let status: () => Promise<Response>

const json = (
  body: unknown,
  code = 200,
) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const allowed = () => Promise.resolve(json({ status: 'allowed', email: ALICE }))
const down = () => Promise.reject(new TypeError('Load failed'))
const silent = () => new Promise<Response>(() => undefined)
/** Access with no session: a redirect to its sign-in page, of which a request that does not follow it is told only that. */
const signInWanted = () => Promise.resolve({ type: 'opaqueredirect', status: 0, ok: false } as Response)

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

beforeEach(() => {
  idb = installFakeIndexedDb()
  installFakeMatchMedia()
  setOnline(true)
  status = allowed
  const nothingToReview = () => Response.json({ recommendations: [], next: null, openCount: 0 })
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => (url.startsWith('/api/recommendations') ? Promise.resolve(nothingToReview()) : status())),
  )
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  idb.uninstall()
  vi.unstubAllGlobals()
  setOnline(true)
})

const gate = (source: LedgerSource) => (
  <ToastProvider>
    <AccessGate source={source} />
  </ToastProvider>
)

const savedKeys = () => [...(idb.stores.get('snapshots')?.keys() ?? [])]

/** Lets `ms` of the clock pass, and then what follows from it: a lazy chunk loads, the store answers, a screen is drawn. */
async function pass(ms = 0) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
  for (let round = 0; round < 6; round++) {
    await act(() => vi.dynamicImportSettled())
    await act(() => vi.advanceTimersByTimeAsync(5))
  }
}

/** Alice opens the app with a connection, so that the device keeps her copy. */
async function aliceVisits() {
  status = allowed
  const view = render(gate(appSource(alices)))
  await pass()
  expect(savedKeys()).toEqual([`ledger:${ALICE}`])
  view.unmount()
}

/** The app, opened with `first` as the server's answer, on a device that holds Alice's copy. */
async function opened(first: () => Promise<Response>) {
  await aliceVisits()
  status = first
  const source = appSource(alices)
  render(gate(source))
  await pass()
  return source
}

const shows = (text: string | RegExp) => screen.queryAllByText(text).length > 0
const notice = () => shows(ENDED)
const canAdd = () => screen.queryByRole('button', { name: 'Add transaction' }) !== null
const room = () => document.documentElement.style.getPropertyValue('--exp-held-notice')

describe('the notice that the sign-in has ended', () => {
  it('shows over the saved copy when Access asks for a sign-in, in place of the banner that blames the server', async () => {
    const source = await opened(signInWanted)

    expect(shows(MARK)).toBe(true)
    expect(canAdd()).toBe(false)
    expect(notice()).toBe(true)
    expect(shows(SAVED)).toBe(true)
    expect(screen.getByRole('button', { name: `${SIGN_IN_AGAIN}: ${ENDED}` })).toBeInTheDocument()
    expect(shows('Showing saved data')).toBe(false)
    // Said once, in one place that a screen reader is told of when it appears.
    expect(screen.getAllByRole('status').filter((el) => el.textContent.includes(ENDED))).toHaveLength(1)
    expect(source.calls).toEqual([])
  })

  it('takes nothing off the device: a sign-in that ended is not a refusal', async () => {
    await opened(signInWanted)
    expect(savedKeys()).toEqual([`ledger:${ALICE}`])
  })

  it('leaves room at the foot of the page while it is up, and gives it back', async () => {
    await opened(signInWanted)
    expect(room()).not.toBe('')

    status = allowed
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(room()).toBe('')
  })

  it('goes once a refresh finds the person signed in, and the app is live', async () => {
    const source = await opened(signInWanted)

    status = allowed
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(notice()).toBe(false)
    expect(canAdd()).toBe(true)
    expect(source.calls).toContain('reference')
  })

  it('stays through a refresh that finds the sign-in still ended, which reads nothing', async () => {
    const source = await opened(signInWanted)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(notice()).toBe(true)
    expect(source.calls).toEqual([])
    expect(savedKeys()).toEqual([`ledger:${ALICE}`])
    // The notice is the reason the refresh found nothing, so no second message says it could not.
    expect(shows("Couldn't refresh")).toBe(false)
  })

  it('asks to wait out of sight while a sheet is open, where it would sit over the sheet’s foot', async () => {
    await opened(signInWanted)
    const [said] = screen.getAllByRole('status').filter((el) => el.textContent.includes(ENDED))
    expect(said!.className).toMatch(/underSheets/)
  })

  it('signs in again by a navigation that waits for the network, where the person is, and by nothing else', async () => {
    const assign = vi.fn()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, href: 'http://localhost/settings?tab=data', assign, reload })
    await opened(signInWanted)
    expect(assign).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: `${SIGN_IN_AGAIN}: ${ENDED}` }))
    expect(assign).toHaveBeenCalledOnce()
    const to = new URL(String(assign.mock.calls[0]![0]))
    expect(isSignInNavigation({ request: { mode: 'navigate' }, url: to })).toBe(true)
    expect(to.pathname).toBe('/settings')
    expect(to.searchParams.get('tab')).toBe('data')
    // A plain load is answered by the saved shell after a few seconds, and would never reach the sign-in page.
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([
    ['fails', down],
    ['gets no answer within the limit', silent],
  ])('gives way to the banner when a later refresh %s: the server may not be there to sign in to', async (_, then) => {
    await opened(signInWanted)
    status = then
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(ACCESS_ANSWER_MS + 1000)
    expect(notice()).toBe(false)
    expect(shows('Showing saved data')).toBe(true)
    expect(shows(MARK)).toBe(true)
    expect(shows("Couldn't refresh")).toBe(true)
  })

  it('gives way to the offline banner when the network goes, and is back when it returns', async () => {
    await opened(signInWanted)
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(notice()).toBe(false)
    expect(shows("You're offline")).toBe(true)

    setOnline(true)
    act(() => void window.dispatchEvent(new Event('online')))
    await pass()
    expect(notice()).toBe(true)
    expect(shows("You're offline")).toBe(false)
  })

  it('shows once a refresh on a copy opened with no network finds the sign-in ended', async () => {
    await opened(down)
    expect(notice()).toBe(false)

    status = signInWanted
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(notice()).toBe(true)
    expect(shows('Showing saved data')).toBe(false)
  })
})

describe('when the browser reports the connection back, on a copy opened with no network', () => {
  /** The app on Alice's copy with no network, and then the network back with `then` as what the server says. */
  async function backOnline(then: () => Promise<Response>) {
    await aliceVisits()
    setOnline(false)
    status = down
    const source = appSource(alices)
    render(gate(source))
    await pass()
    expect(shows(MARK)).toBe(true)
    expect(notice()).toBe(false)

    const asked = vi.fn(then)
    status = asked
    setOnline(true)
    act(() => void window.dispatchEvent(new Event('online')))
    await pass()
    return { asked, source }
  }

  it('says the sign-in has ended without a refresh, having asked the server once and no more', async () => {
    const { asked, source } = await backOnline(signInWanted)
    expect(notice()).toBe(true)
    expect(shows('Showing saved data')).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(source.calls).toEqual([])

    await pass(30_000)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('brings the app up to date without a refresh when the person is still signed in', async () => {
    const { asked, source } = await backOnline(allowed)
    await pass(1000)
    expect(canAdd()).toBe(true)
    expect(notice()).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(source.calls).toContain('reference')
  })

  it('asks nothing on that report once the server has named the person', async () => {
    await opened(allowed)
    const asked = vi.fn(allowed)
    status = asked
    act(() => void window.dispatchEvent(new Event('online')))
    await pass()
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the notice is not shown', () => {
  it('when the app is live', async () => {
    await opened(allowed)
    expect(canAdd()).toBe(true)
    expect(notice()).toBe(false)
  })

  it('with no network, where the copy says it is offline', async () => {
    await aliceVisits()
    setOnline(false)
    status = down
    render(gate(appSource(alices)))
    await pass()
    expect(shows(MARK)).toBe(true)
    expect(notice()).toBe(false)
  })

  it('when the request fails on a network that says it is there', async () => {
    await opened(down)
    expect(shows('Showing saved data')).toBe(true)
    expect(notice()).toBe(false)
  })

  it('when the server gives no answer within the limit', async () => {
    await opened(silent)
    await pass(ACCESS_ANSWER_MS)
    expect(shows('Showing saved data')).toBe(true)
    expect(notice()).toBe(false)
  })

  it.each([500, 503])('when the server answers %i, which shows no copy either', async (code) => {
    await opened(() => Promise.resolve(json({ error: 'Not set up' }, code)))
    expect(shows(MARK)).toBe(false)
    expect(notice()).toBe(false)
    expect(savedKeys()).toEqual([`ledger:${ALICE}`])
  })

  it.each([401, 403])('when the server refuses the person with a %i, which removes the copy', async (code) => {
    await opened(() => Promise.resolve(json({ error: 'Not allowed' }, code)))
    expect(notice()).toBe(false)
    expect(savedKeys()).toEqual([])
  })

  it('with no saved copy: the screen that says the session may have expired offers the sign-in itself', async () => {
    status = signInWanted
    render(gate(appSource(alices)))
    await pass()
    expect(notice()).toBe(false)
    expect(shows('Your session may have expired. Sign in again to continue.')).toBe(true)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })
})
