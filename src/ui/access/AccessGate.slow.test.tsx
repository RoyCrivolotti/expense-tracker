/**
 * The access check on a connection that takes the request and is slow to answer, or never does. Nothing kept on the
 * device is shown before the server has had its time, since the page cannot know who is signed in; after it, a saved
 * copy opens for the person it names, and what the server says later still decides. The clock is the test's.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS, LEDGER_ANSWER_MS } from '#src/data/answerLimits.ts'
import { ApiError } from '#src/data/apiClient.ts'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import type { ExpenseDataset } from '#src/domain/types.ts'
import { appSource } from '#src/testing/appSource.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { type FakeIndexedDb, installFakeIndexedDb } from '#src/testing/fakeIndexedDb.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { ToastProvider } from '../hooks/ToastProvider'
import { AccessGate } from './AccessGate'

const ALICE = 'alice@example.com'
const BOB = 'bob@example.com'
const base = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })
const newest = sortedMonths(base.transactions.map((t) => t.budgetMonth)).at(-1)!
/** A ledger with one row no other has, dated last so that the Dashboard lists it. */
const ledgerOf = (mark: string): ExpenseDataset => ({
  ...base,
  transactions: [
    ...base.transactions,
    makeTransaction({ id: 900_001, date: `${newest}-28`, budgetMonth: newest, description: mark, amountCents: 1234 }),
  ],
})
const alices = ledgerOf('Only in Alice’s ledger')
const bobs = ledgerOf('Only in Bob’s ledger')

let idb: FakeIndexedDb
/** What the server says of the person, each time it is asked. */
let status: () => Promise<Response>

const json = (
  body: unknown,
  code = 200,
) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const allowed = (who: string) => () => Promise.resolve(json({ status: 'allowed', email: who }))
const down = () => Promise.reject(new TypeError('Load failed'))
const refusing = (code: number) => () => Promise.resolve(json({ error: 'Not allowed' }, code))

/** A request the server takes and answers only when the test says, with whatever it says then. */
function slow() {
  let answer = (_with: () => Promise<Response>) => undefined as void
  const held = new Promise<() => Promise<Response>>((resolve) => {
    answer = resolve
  })
  return { ask: () => held.then((next) => next()), answer }
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

beforeEach(() => {
  idb = installFakeIndexedDb()
  installFakeMatchMedia()
  setOnline(true)
  status = allowed(ALICE)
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

/**
 * Lets `ms` of the clock pass, and then what follows from it: a lazy chunk loads, the store answers, a screen is
 * drawn and asks the store in turn. Each round is a few milliseconds of the clock, far inside any limit.
 */
async function pass(ms = 0) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
  for (let round = 0; round < 6; round++) {
    await act(() => vi.dynamicImportSettled())
    await act(() => vi.advanceTimersByTimeAsync(5))
  }
}

/** Alice opens the app with a connection, so that the device keeps her copy. */
async function aliceVisits() {
  status = allowed(ALICE)
  const view = render(gate(appSource(alices)))
  await pass()
  expect(savedKeys()).toEqual([`ledger:${ALICE}`])
  view.unmount()
}

const shows = (text: string | RegExp) => screen.queryAllByText(text).length > 0
const canAdd = () => screen.queryByRole('button', { name: 'Add transaction' }) !== null

describe('a server that is slow to say who is signed in, with a saved copy', () => {
  it('shows nothing of the copy until the limit, then the copy, read-only, with nothing read', async () => {
    await aliceVisits()
    const asked = slow()
    status = asked.ask
    const source = appSource(alices)
    render(gate(source))

    await pass(ACCESS_ANSWER_MS - 100)
    expect(shows('Checking access')).toBe(true)
    expect(shows('Only in Alice’s ledger')).toBe(false)

    await pass(100)
    expect(shows('Only in Alice’s ledger')).toBe(true)
    expect(shows('Showing saved data')).toBe(true)
    expect(shows(/Couldn't reach the server .*Editing is disabled until then/)).toBe(true)
    expect(canAdd()).toBe(false)
    expect(source.calls).toEqual([])
  })

  it('brings the app up to date where it is when the answer names the same person', async () => {
    await aliceVisits()
    const asked = slow()
    status = asked.ask
    const source = appSource(alices)
    render(gate(source))
    await pass(ACCESS_ANSWER_MS)
    const before = screen.getByText('Recent activity')

    asked.answer(allowed(ALICE))
    await pass()
    expect(source.calls).toContain('reference')
    expect(shows('Showing saved data')).toBe(false)
    expect(canAdd()).toBe(true)
    // The same element, so the screens were not built again: a place in a list and what was typed are kept.
    expect(screen.getByText('Recent activity')).toBe(before)
  })

  it('replaces the copy with the other person’s ledger when the answer names someone else', async () => {
    await aliceVisits()
    const asked = slow()
    status = asked.ask
    render(gate(appSource(bobs)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows('Only in Alice’s ledger')).toBe(true)

    asked.answer(allowed(BOB))
    await pass()
    expect(shows('Only in Alice’s ledger')).toBe(false)
    expect(shows('Only in Bob’s ledger')).toBe(true)
    expect(savedKeys()).toEqual([`ledger:${BOB}`])
  })

  it.each([
    ['a person it has not let in', () => Promise.resolve(json({ status: 'rejected', email: ALICE }))],
    ['a 401', refusing(401)],
    ['a 403', refusing(403)],
  ])('takes the copy off the screen and off the device when the answer is %s', async (_, answer) => {
    await aliceVisits()
    const asked = slow()
    status = asked.ask
    render(gate(appSource(alices)))
    await pass(ACCESS_ANSWER_MS)
    expect(shows('Only in Alice’s ledger')).toBe(true)

    asked.answer(answer)
    await pass()
    expect(shows('Only in Alice’s ledger')).toBe(false)
    expect(savedKeys()).toEqual([])
  })

  it.each([
    ['fails', down],
    ['is a 503', refusing(503)],
  ])('stays on the copy, and keeps it, when the answer %s', async (_, answer) => {
    await aliceVisits()
    const asked = slow()
    status = asked.ask
    render(gate(appSource(alices)))
    await pass(ACCESS_ANSWER_MS)

    asked.answer(answer)
    await pass()
    expect(shows('Only in Alice’s ledger')).toBe(true)
    expect(shows('Showing saved data')).toBe(true)
    expect(savedKeys()).toEqual([`ledger:${ALICE}`])
  })
})

describe('a server that is slow to say who is signed in, with no copy', () => {
  it('keeps the loading screen until the limit, then says it cannot be reached, with Try again', async () => {
    const asked = slow()
    status = asked.ask
    render(gate(appSource(alices)))

    await pass(ACCESS_ANSWER_MS - 100)
    expect(shows('Checking access')).toBe(true)

    await pass(100)
    expect(screen.getByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('opens the app when the answer comes after that', async () => {
    const asked = slow()
    status = asked.ask
    render(gate(appSource(alices)))
    await pass(ACCESS_ANSWER_MS)

    asked.answer(allowed(ALICE))
    await pass()
    expect(shows('Only in Alice’s ledger')).toBe(true)
    expect(canAdd()).toBe(true)
  })

  it('on Try again shows the wait again and takes the answer already on its way, without asking a second time', async () => {
    const first = slow()
    status = vi.fn(first.ask)
    render(gate(appSource(bobs)))
    await pass(ACCESS_ANSWER_MS)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pass()
    expect(shows('Checking access')).toBe(true)
    expect(status).toHaveBeenCalledTimes(1)

    first.answer(allowed(BOB))
    await pass()
    expect(shows('Only in Bob’s ledger')).toBe(true)
  })

  it('says again that it cannot be reached when the wait shown by Try again runs out too', async () => {
    status = slow().ask
    render(gate(appSource(bobs)))
    await pass(ACCESS_ANSWER_MS)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pass(ACCESS_ANSWER_MS - 100)
    expect(shows('Checking access')).toBe(true)
    await pass(100)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('asks again on Try again once the request has failed', async () => {
    status = vi.fn(down)
    render(gate(appSource(bobs)))
    await pass()
    expect(screen.getByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument()

    status = allowed(BOB)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pass()
    expect(shows('Only in Bob’s ledger')).toBe(true)
  })

  it.each([true, false])(
    'a server that takes 6 seconds each time opens the app at 6 seconds, Try again pressed whenever offered: %s',
    async (pressed) => {
      const TAKES_MS = 6000
      status = vi.fn(
        () =>
          new Promise<Response>((resolve) =>
            setTimeout(() => resolve(json({ status: 'allowed', email: BOB })), TAKES_MS),
          ),
      )
      render(gate(appSource(bobs)))
      for (let at = 0; at < TAKES_MS - 200; at += 100) {
        await act(() => vi.advanceTimersByTimeAsync(100))
        const again = screen.queryByRole('button', { name: 'Try again' })
        if (pressed && again) fireEvent.click(again)
      }
      expect(shows('Only in Bob’s ledger')).toBe(false)
      await pass(200)
      expect(shows('Only in Bob’s ledger')).toBe(true)
      expect(status).toHaveBeenCalledTimes(1)
    },
  )
})

describe('a server that answers at once, with a copy that is someone else’s', () => {
  it('never shows it, and removes it', async () => {
    await aliceVisits()
    status = allowed(BOB)
    const source = appSource(bobs)
    const read = source.readReferencePart.bind(source)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    source.readReferencePart = () => held.then(read)
    render(gate(source))
    await pass()

    expect(shows('Only in Alice’s ledger')).toBe(false)
    expect(savedKeys()).toEqual([])

    release()
    await pass()
    expect(shows('Only in Bob’s ledger')).toBe(true)
    expect(shows('Only in Alice’s ledger')).toBe(false)
  })
})

describe('a refresh while the app is open on a copy the server has not confirmed', () => {
  it('asks who is signed in, and brings the app up to date when it is the same person', async () => {
    await aliceVisits()
    status = down
    const source = appSource(alices)
    render(gate(source))
    await pass()
    expect(shows('Showing saved data')).toBe(true)
    expect(source.calls).toEqual([])

    status = allowed(ALICE)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(source.calls).toContain('reference')
    expect(shows('Showing saved data')).toBe(false)
    expect(canAdd()).toBe(true)
    expect(shows('Updated')).toBe(true)
  })

  it('reads nothing for the copy’s owner, and keeps nothing under their name, when the server names someone else', async () => {
    await aliceVisits()
    status = down
    const source = appSource(bobs)
    render(gate(source))
    await pass()
    expect(shows('Only in Alice’s ledger')).toBe(true)

    status = allowed(BOB)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(shows('Only in Bob’s ledger')).toBe(true)
    expect(shows('Only in Alice’s ledger')).toBe(false)
    // One read, by the app that opened for Bob: the one open on Alice's copy read nothing to keep as hers.
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
    expect(savedKeys()).toEqual([`ledger:${BOB}`])
  })

  it('reads nothing and says it could not refresh while the server still does not answer', async () => {
    await aliceVisits()
    status = down
    const source = appSource(alices)
    render(gate(source))
    await pass()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)
    expect(source.calls).toEqual([])
    expect(shows('Showing saved data')).toBe(true)
    expect(shows("Couldn't refresh")).toBe(true)
  })

  it('gives up on a server that takes the request and does not answer, after the limit', async () => {
    await aliceVisits()
    status = down
    render(gate(appSource(alices)))
    await pass()

    status = slow().ask
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(ACCESS_ANSWER_MS + 1000)
    expect(shows("Couldn't refresh")).toBe(true)
    expect(shows('Showing saved data')).toBe(true)
  })
})

describe('a read of the ledger the server refuses after it let the person in', () => {
  it('leaves the app the server opened where it is when the access check then fails on the network', async () => {
    await aliceVisits()
    const source = appSource(alices)
    render(gate(source))
    await pass()
    expect(canAdd()).toBe(true)

    source.readReferencePart = () => Promise.reject(new ApiError('Not allowed', 403))
    status = down
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)

    // The ledger's own screen says what happened: the gate has not closed the app on a failed request.
    expect(screen.getByRole('heading', { name: "Couldn't load expense data" })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Can’t reach the server' })).toBeNull()
    expect(shows('Checking access')).toBe(false)
  })

  it.each([401, 403])('asks who they are again on a %i, and shows what the server says then', async (code) => {
    await aliceVisits()
    const source = appSource(alices)
    render(gate(source))
    await pass()
    expect(canAdd()).toBe(true)

    source.readReferencePart = () => Promise.reject(new ApiError('Not allowed', code))
    status = () => Promise.resolve(json({ status: 'rejected', email: ALICE }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
    await pass(1000)

    expect(shows('Only in Alice’s ledger')).toBe(false)
    expect(shows(ALICE)).toBe(true)
    expect(savedKeys()).toEqual([])
  })
})

describe('a server that is slow to send the ledger, with a saved copy', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(window, 'scrollY')
    Reflect.deleteProperty(document, 'elementsFromPoint')
  })

  it('keeps the reader where they are when the banner comes, some seconds after the copy', async () => {
    await aliceVisits()
    const source = appSource(alices)
    source.readReferencePart = () => new Promise(() => undefined)
    render(gate(source))
    await pass()
    expect(shows('Showing saved data')).toBe(false)

    // The reader is on that row, down the page, and the banner takes 89px above it.
    const reading = screen.getByText('Only in Alice’s ledger')
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => 400 })
    document.elementsFromPoint = () => [reading]
    vi.spyOn(reading, 'getBoundingClientRect').mockImplementation(
      () => ({ top: shows('Showing saved data') ? 389 : 300 }) as DOMRect,
    )
    const moved = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
    await pass(LEDGER_ANSWER_MS)
    expect(shows('Showing saved data')).toBe(true)
    expect(moved).toHaveBeenCalledWith({ top: 89, behavior: 'instant' })
  })
})
