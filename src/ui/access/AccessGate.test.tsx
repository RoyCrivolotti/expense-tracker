/**
 * The access check that does not answer. With the network out, a device that holds a copy of someone's data opens the
 * app on it, read-only, for the person it names; with none it says what happened. Each test visits the app online
 * once, as the person did, and then loses the network or the server, so the copy under test is the one the app
 * wrote itself.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { SNAPSHOT_VERSION, withStore } from '#src/data/offlineCache.ts'
import { type FakeIndexedDb, installFakeIndexedDb } from '#src/testing/fakeIndexedDb.ts'
import { appSource } from '#src/testing/appSource.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { ToastProvider } from '../hooks/ToastProvider'
import { AccessGate } from './AccessGate'

const ALICE = 'alice@example.com'
const BOB = 'bob@example.com'
const dataset = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })

type Answer =
  | 'allowed'
  | 'rejected'
  | 401
  | 403
  | 503
  | 'down'
  | 'worded like down'
  | 'without Expenses'
  | 'owner without Expenses'
  | 'with Expenses'

/** The groups of a person the server has let in, with or without the one this app is for. */
const groups = (expenses: boolean) => ({ expenses, finance: true, legacy: false, oncall: false })

let idb: FakeIndexedDb
let statusFor: Answer

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

function answer(
  who: string,
  kind: Answer,
): Response | Promise<never> {
  if (kind === 'down') return Promise.reject(new TypeError('Load failed'))
  // An answer whose text reads like a lost connection is still an answer.
  if (kind === 'worded like down') return new Response(JSON.stringify({ error: 'Load failed' }), { status: 503 })
  const json = (
    body: unknown,
    status = 200,
  ) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (kind === 'without Expenses') return json({ status: 'allowed', email: who, groups: groups(false) })
  if (kind === 'owner without Expenses')
    return json({ status: 'allowed', email: who, isOwner: true, groups: groups(false) })
  if (kind === 'with Expenses') return json({ status: 'allowed', email: who, groups: groups(true) })
  if (typeof kind === 'number') return json({ error: kind === 503 ? 'Access is not set up' : 'Not allowed' }, kind)
  return json({ status: kind, email: who })
}

beforeEach(() => {
  idb = installFakeIndexedDb()
  installFakeMatchMedia()
  setOnline(true)
  statusFor = 'allowed'
  // The app reads the payments to review once it opens; none are open here.
  const nothingToReview = () => Response.json({ recommendations: [], next: null, openCount: 0 })
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(url.startsWith('/api/recommendations') ? nothingToReview() : answer(ALICE, statusFor)),
    ),
  )
})

afterEach(() => {
  idb.uninstall()
  vi.unstubAllGlobals()
  setOnline(true)
})

/** The copy the app keeps of Alice's ledger. */
const COPY = `ledger:${ALICE}`

/** A ledger read in parts and nothing else, whose server is out of reach when `fails`. */
const partsOnly = (fails = false) =>
  appSource(dataset, fails ? { readReferencePart: () => Promise.reject(new TypeError('Load failed')) } : {})

const gate = (source: LedgerSource) => (
  <ToastProvider>
    <AccessGate source={source} />
  </ToastProvider>
)

const savedKeys = () => [...(idb.stores.get('snapshots')?.keys() ?? [])]

/**
 * Lets the gate's clean-up run to its end (a lazy import, then a few turns of the store). A copy that is still there
 * afterwards is one the gate left alone, not one it has not got to yet.
 */
async function afterCleanUp() {
  await vi.dynamicImportSettled()
  await idb.settled()
}

/** The person opens the app with a connection, so that it keeps a copy for next time. */
async function visitOnline(source: LedgerSource = partsOnly()) {
  const view = render(gate(source))
  await screen.findByText('Recent activity')
  await waitFor(() => expect(savedKeys()).toContain(COPY))
  view.unmount()
}

/** Puts a record in the store as it is, for the copies the app itself does not write. */
const put = (record: Record<string, unknown>) =>
  withStore(
    'readwrite',
    (store) =>
      new Promise<void>((resolve, reject) => {
        const request = store.put(record)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error ?? new Error('put failed'))
      }),
  )

/** The copy a build that loaded the whole dataset kept of Alice's, which the app can no longer open. */
const OLDER_COPY = 'latest'
const putOlderCopy = () => put({ key: OLDER_COPY, version: SNAPSHOT_VERSION, owner: ALICE, dataset })

describe('with the network out and a copy saved', () => {
  it('opens the app on the copy, read-only, for the person it names', async () => {
    await visitOnline()
    statusFor = 'down'
    setOnline(false)
    const unread = partsOnly()

    render(gate(unread))

    expect(await screen.findByText('Recent activity')).toBeInTheDocument()
    expect(screen.getByText("You're offline")).toBeInTheDocument()
    expect(screen.getByText(/Viewing saved data from .*Editing is disabled until you reconnect/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument()
    expect(unread.calls).toEqual([])
    expect(screen.queryByText('Can’t reach the server')).not.toBeInTheDocument()
  })

  it('opens nothing when the copy an older build kept of the whole dataset is all the device has, and says so', async () => {
    await putOlderCopy()
    statusFor = 'down'
    setOnline(false)

    render(gate(partsOnly()))

    expect(await screen.findByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
  })

  it('offers Sign in there when the browser is online and the server does not answer', async () => {
    await putOlderCopy()
    statusFor = 'down'

    render(gate(partsOnly(true)))

    expect(await screen.findByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
  })

  it('opens it too when the browser says it is online but the server does not answer, and says so', async () => {
    await visitOnline()
    statusFor = 'down'

    render(gate(partsOnly(true)))

    expect(await screen.findByText('Recent activity')).toBeInTheDocument()
    expect(screen.getByText('Showing saved data')).toBeInTheDocument()
    expect(screen.getByText(/Couldn't reach the server .*Editing is disabled until then/)).toBeInTheDocument()
  })

  it('opens it for no one when the copies name two people', async () => {
    await visitOnline()
    statusFor = 'down'
    setOnline(false)
    await put({ key: `ledger:${BOB}`, version: SNAPSHOT_VERSION, owner: BOB })

    render(gate(partsOnly()))

    expect(await screen.findByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
  })
})

describe('with the network out and a store that does not answer', () => {
  afterEach(() => vi.useRealTimers())

  it('says the person is offline after three seconds, with Try again, and not Checking access for ever', async () => {
    await visitOnline()
    idb.hangOpen()
    statusFor = 'down'
    setOnline(false)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    render(gate(partsOnly(true)))
    await act(() => vi.dynamicImportSettled())
    await act(() => vi.advanceTimersByTimeAsync(2999))
    expect(screen.getByText('Checking access')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))

    expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
  })
})

describe('with the network out and no copy', () => {
  it('says the person is offline and offers Try again, which opens the app once there is a connection', async () => {
    statusFor = 'down'
    setOnline(false)
    render(gate(partsOnly()))

    expect(await screen.findByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()

    statusFor = 'allowed'
    setOnline(true)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Recent activity')).toBeInTheDocument()
  })

  it('keeps today’s wording and Sign in while the browser thinks it is online', async () => {
    statusFor = 'down'
    render(gate(partsOnly()))

    expect(await screen.findByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })
})

describe('when the server answers', () => {
  it.each([401, 403, 503] as const)('shows the screen for a %i whatever the device holds', async (code) => {
    await visitOnline()
    statusFor = code
    setOnline(false)

    render(gate(partsOnly(true)))

    expect(await screen.findByRole('heading', { name: 'Couldn’t check access' })).toBeInTheDocument()
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
    // A 401 or a 403 is a refusal, so what the device kept is dropped; a 503 is the server failing, which says nothing about the person.
    await afterCleanUp()
    expect(savedKeys()).toEqual(code === 503 ? [COPY] : [])
  })

  it('tells an answer from a lost connection by what happened and not by its words', async () => {
    await visitOnline()
    statusFor = 'worded like down'
    setOnline(false)

    render(gate(partsOnly(true)))

    expect(await screen.findByRole('heading', { name: 'You’re offline' })).toBeInTheDocument()
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
    await afterCleanUp()
    expect(savedKeys()).toEqual([COPY])
  })

  it('drops every copy, an older build’s too, for a person it refuses', async () => {
    await visitOnline()
    await putOlderCopy()
    statusFor = 'rejected'

    render(gate(partsOnly()))

    await screen.findByText(ALICE)
    await waitFor(() => expect(savedKeys()).toEqual([]))
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
  })

  it('drops every copy, an older build’s too, for a person who is allowed but has no Expenses group', async () => {
    await visitOnline()
    await putOlderCopy()
    statusFor = 'without Expenses'

    render(gate(partsOnly()))

    expect(await screen.findByRole('heading', { name: 'No expense tracker access' })).toBeInTheDocument()
    await waitFor(() => expect(savedKeys()).toEqual([]))
  })

  // The source cannot load, so the app shows only what the device kept: the copy is still there if it opens on it,
  // and nothing puts it back if it does not.
  it.each(['owner without Expenses', 'with Expenses'] as const)('keeps the copy for %s', async (kind) => {
    await visitOnline()
    statusFor = kind

    render(gate(partsOnly(true)))

    expect(await screen.findByText('Recent activity')).toBeInTheDocument()
    await afterCleanUp()
    expect(savedKeys()).toEqual([COPY])
  })

  it('removes the copy an older build kept once the ledger is saved', async () => {
    await putOlderCopy()

    await visitOnline()

    await waitFor(() => expect(savedKeys()).toEqual([COPY]))
  })

  it('opens the app as before when the person is allowed, and keeps the copy', async () => {
    await visitOnline()

    render(gate(partsOnly()))

    expect(await screen.findByText('Recent activity')).toBeInTheDocument()
    expect(screen.queryByText('Showing saved data')).not.toBeInTheDocument()
    // The control for the read-only test above: with the server in reach the same source can add.
    expect(screen.getByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
    expect(savedKeys()).toEqual([COPY])
  })
})
