/**
 * The access gate over the whole app, on a host of the app's own sign-in, with the server played by the test: what it
 * says of the person each time it is asked, two people with a ledger each, and a clock that moves when told to. The
 * answers have the fields and headers of `functions/_shared/auth/sessionStatus.ts` and `resolveIdentity.ts`.
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import type { LedgerSource } from '../data/dataSource'
import { sortedMonths } from '../domain/engine/dates'
import type { ExpenseDataset } from '../domain/types'
import { AccessGate } from '../ui/access/AccessGate'
import { ToastProvider } from '../ui/hooks/ToastProvider'
import { appSource } from './appSource'
import { makeTransaction } from './factories'
import { type FakeIndexedDb, installFakeIndexedDb } from './fakeIndexedDb'
import { installFakeMatchMedia } from './fakeMatchMedia'
import { syntheticLedger } from './syntheticLedger'

/** Two people who signed up at the new address, so neither has an address for a key. */
export const ANA = 'u1041'
export const BEN = 'u1042'
/** The carried-over ledger's owner: their address is their account at both addresses. */
export const OWNER = 'owner@example.com'

const base = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })
const newest = sortedMonths(base.transactions.map((t) => t.budgetMonth)).at(-1)!
/** The description of a row only `who` has, dated last so that the Dashboard lists it. */
export const mark = (who: string): string => `Only in the ledger of ${who}`
export const ledgerOf = (who: string): ExpenseDataset => ({
  ...base,
  transactions: [
    ...base.transactions,
    makeTransaction({ id: 900_001, date: `${newest}-28`, budgetMonth: newest, description: mark(who) }),
  ],
})

export const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

/** What the status route says at the old address: no `via`, no `account`, no `entitlement`. */
export const accessAnswer = (email: string) => () => Promise.resolve(json({ status: 'allowed', email }))

/** What it says on a host of the app's own sign-in. `extra` replaces fields, and `undefined` leaves one out. */
export const sessionAnswer =
  (
    account: string,
    extra: Record<string, unknown> = {},
  ) =>
  (): Promise<Response> =>
    Promise.resolve(
      json({
        status: 'allowed',
        via: 'session',
        account,
        email: account.includes('@') ? account : `${account}@relay.example.com`,
        groups: { expenses: true, finance: false, legacy: false, oncall: false },
        entitlement: { state: 'free', entitled: true, until: null, renews: false, productId: null, removeAfter: null },
        isNew: false,
        sessions: 1,
        signIns: [],
        ...extra,
      }),
    )

export const NOT_ENTITLED = {
  entitlement: {
    state: 'lapsed',
    entitled: false,
    until: null,
    renews: false,
    productId: null,
    removeAfter: null,
  },
}

/** The two marked 401s, and the refusals that carry no mark. */
export const ranOut = () =>
  Promise.resolve(json({ error: 'Not signed in' }, 401, { 'WWW-Authenticate': 'Keel-Session' }))
export const ended = () =>
  Promise.resolve(json({ error: 'Signed out' }, 401, { 'WWW-Authenticate': 'Keel-Session-Ended' }))
export const refused = (status: number) => () => Promise.resolve(json({ error: 'Not allowed' }, status))
export const down = () => Promise.reject(new TypeError('Load failed'))
export const silent = () => new Promise<Response>(() => undefined)

/** A request the server takes and answers only when the test says, with whatever it says then. */
export function slow() {
  let answer = (_with: () => Promise<Response>) => undefined as void
  const held = new Promise<() => Promise<Response>>((resolve) => {
    answer = resolve
  })
  return { ask: () => held.then((next) => next()), answer }
}

/** The question of who is signed in, asked with somebody there or with nobody (`?unattended`). */
export const isStatus = (url: unknown): boolean => String(url).split('?')[0] === '/api/access/status'

export interface Server {
  /** What the server says of the person, each time it is asked. */
  status: () => Promise<Response>
  /** What it says to any other request. */
  other: () => Promise<Response>
  /** What it says to the sign-in routes (`/api/auth/...`), by route: by default as a host of its own does. */
  auth: Record<string, (init?: RequestInit) => Promise<Response>>
  idb: FakeIndexedDb
  clearAppBadge: ReturnType<typeof vi.fn>
}

export function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

/** Installs the browser and the server for every test of the file, and takes them away after. */
export function installServer(): Server {
  const server = {} as Server
  // The sign-in screen is a chunk of its own. Loaded here, its first showing takes as long as any later one, as in a
  // browser where it has been fetched; a test then waits for what the screen does, and not for the test runner.
  beforeAll(() => import('../ui/access/SignInScreen'))
  beforeEach(() => {
    localStorage.clear()
    server.idb = installFakeIndexedDb()
    server.status = sessionAnswer(ANA)
    server.other = () => Promise.resolve(json({ recommendations: [], next: null, openCount: 0 }))
    server.auth = {
      ways: () => Promise.resolve(json({ providers: ['google', 'apple'], review: false, test: false })),
      start: () => Promise.resolve(json({ authorizeUrl: 'https://provider.example/authorize' })),
      redeem: () => Promise.resolve(json({ ok: true, account: ANA })),
    }
    server.clearAppBadge = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: server.clearAppBadge })
    installFakeMatchMedia()
    setOnline(true)
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (isStatus(url)) return server.status()
        const route = /^\/api\/auth\/(.+)$/.exec(url)?.[1]
        const answer = route === undefined ? undefined : server.auth[route]
        return answer ? answer(init) : server.other()
      }),
    )
    reload.mockClear()
    vi.stubGlobal('location', { ...window.location, reload })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    server.idb.uninstall()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'clearAppBadge')
    localStorage.clear()
    setOnline(true)
  })
  return server
}

/**
 * Lets `ms` of the clock pass, and then what follows from it: a lazy chunk loads, the store answers, a screen is
 * drawn and asks the store in turn. Each round is a few milliseconds of the clock, far inside any limit.
 */
export async function pass(ms = 0): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms))
  for (let round = 0; round < 6; round++) {
    await act(() => vi.dynamicImportSettled())
    await act(() => vi.advanceTimersByTimeAsync(5))
  }
}

/** The page on the screen, as `location.reload` finds it. */
let page: { source: LedgerSource; unmount: () => void } | null = null

export function openGate(source: LedgerSource) {
  const view = render(
    <ToastProvider>
      <AccessGate source={source} />
    </ToastProvider>,
  )
  page = { source, unmount: view.unmount }
  return view
}

/** A page that loads itself again: what was on the screen is gone, and the app starts from nothing over the same server. */
const reload = vi.fn(() => {
  const { source, unmount } = page!
  setTimeout(() => {
    unmount()
    openGate(source)
  }, 0)
})
export const loadedAgain = (): number => reload.mock.calls.length

export const savedKeys = (server: Server): IDBValidKey[] => [...(server.idb.stores.get('snapshots')?.keys() ?? [])]

/** `who` opens the app with a connection, so that the device keeps their copy, and leaves. */
export async function visit(
  server: Server,
  who: string,
  status = sessionAnswer(who),
): Promise<void> {
  server.status = status
  const view = openGate(appSource(ledgerOf(who)))
  await pass()
  expect(savedKeys(server)).toEqual([`ledger:${who}`])
  view.unmount()
}

export const shows = (text: string | RegExp): boolean => screen.queryAllByText(text).length > 0
export const canAdd = (): boolean => screen.queryByRole('button', { name: 'Add transaction' }) !== null
