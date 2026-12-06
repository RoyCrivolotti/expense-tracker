import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sortedMonths } from '../domain/engine/dates'
import { seriesFromTransactions } from '../domain/engine/recurringSeries'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, SIZE_POLICY } from '../domain/ledger'
import type { ExpenseDataset } from '../domain/types'
import { adversarialLedger } from '../testing/adversarialLedger'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import { memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { buildOverviewData } from './analytics/overview/overviewModel'
import type { ExpenseModel } from './useExpenseData'
import { useLedgerData } from './useLedgerData'

const WINDOWED: HydrationPolicy = { fullBelowRows: 0, dataMonths: HYDRATED_DATA_MONTHS }
const OWNER = 'alex@example.com'
const big = adversarialLedger()
const small = syntheticLedger({ months: 12, perMonth: 10, seed: 1 })

let fake: FakeIndexedDb

/** jsdom has no navigator.onLine setter; replace just that property. */
function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

beforeEach(() => {
  fake = installFakeIndexedDb()
  setOnline(true)
})

afterEach(() => {
  fake.uninstall()
  setOnline(true)
})

interface Stored {
  savedAt: string
  ledger: { series: unknown; rows: Array<[string, unknown]> }
}
const stored = () => fake.stores.get('snapshots')?.get(`ledger:${OWNER}`) as Stored | undefined

/** What the Overview shows for `month` as a closed month and, for the newest, as the open one. */
function overview(
  model: ExpenseModel,
  month: string,
  open: string,
) {
  const options = { period: 'month', compare: 'prevMonth', basis: 'committed' } as const
  return buildOverviewData(model, { ...options, month, today: `${open}-12`, openMonth: open })
}

/** Opens `dataset` online as `OWNER`, lets `act` run on it, and closes it once the copy holds what `saved` says. */
async function online(
  dataset: ExpenseDataset,
  policy: HydrationPolicy | undefined,
  act: (data: ReturnType<typeof useLedgerData>) => void,
  saved: (record: Stored) => boolean,
) {
  const source = memorySource(dataset)
  const hook = renderHook(() => useLedgerData(source, { owner: OWNER, ...(policy ? { policy } : {}) }))
  await waitFor(() => expect(hook.result.current.status).toBe('ready'))
  act(hook.result.current)
  await waitFor(() => expect(stored() && saved(stored()!)).toBe(true))
  const model = hook.result.current.model!
  hook.unmount()
  return model
}

async function offline(
  dataset: ExpenseDataset,
  policy?: HydrationPolicy,
) {
  setOnline(false)
  const source = memorySource(dataset)
  const hook = renderHook(() => useLedgerData(source, { owner: OWNER, ...(policy ? { policy } : {}) }))
  await waitFor(() => expect(hook.result.current.status).toBe('ready'))
  expect(hook.result.current.fromCache).toBe(true)
  expect(source.calls).toEqual([])
  return hook.result.current.model!
}

describe('useLedgerData, the series in the copy of a window', () => {
  const months = sortedMonths(big.transactions.map((t) => t.budgetMonth))
  const newest = months.at(-1)!

  it('keeps them once a screen has had them read, and offline gives the figures they gave online, with no note', async () => {
    const shown = await online(
      big,
      WINDOWED,
      (data) => void act(() => void data.model!.watchHistory!()),
      (record) => record.ledger.series !== null,
    )
    expect(stored()!.ledger.series).toEqual(seriesFromTransactions(big.transactions))
    const kept = await offline(big, WINDOWED)
    expect(kept.historyNote).toBeUndefined()
    expect(kept.history).toEqual(shown.history)
    for (const month of [newest, months.at(-4)!])
      expect(overview(kept, month, newest)).toEqual(overview(shown, month, newest))
  })

  it('keeps none while no screen has read them, and offline says the figures use the months saved', async () => {
    await online(
      big,
      WINDOWED,
      () => undefined,
      (record) => record.ledger.series === null,
    )
    const kept = await offline(big, WINDOWED)
    expect(kept.history).toBeUndefined()
    expect(kept.historyNote).toBe('The fixed and flexible figures use only the months available offline.')
    expect(kept.recent).toBeUndefined()
  })
})

describe('useLedgerData, the copy of a ledger the size policy holds in full', () => {
  it('keeps no series, and offline gives the model and the figures it gave online, with nothing added', async () => {
    const months = sortedMonths(small.transactions.map((t) => t.budgetMonth))
    const shown = await online(
      small,
      SIZE_POLICY,
      (data) => void act(() => void data.model!.watchHistory?.()),
      () => true,
    )
    expect(stored()!.ledger.series).toBeNull()
    const kept = await offline(small, SIZE_POLICY)
    for (const key of ['history', 'historyNote', 'savedMonths', 'sums', 'exportAll', 'recent', 'newestCharges'])
      expect(kept).not.toHaveProperty(key)
    expect(kept.dataset).toEqual(shown.dataset)
    expect(kept.months).toEqual(shown.months)
    for (const month of months)
      expect(overview(kept, month, months.at(-1)!)).toEqual(overview(shown, month, months.at(-1)!))
  })
})

describe('useLedgerData, the copy of a small ledger by default', () => {
  it('keeps the series once a screen has read them, and offline gives the figures it gave online', async () => {
    const months = sortedMonths(small.transactions.map((t) => t.budgetMonth))
    const shown = await online(
      small,
      undefined,
      (data) => void act(() => void data.model!.watchHistory!()),
      (record) => record.ledger.series !== null,
    )
    const kept = await offline(small)
    expect(kept.sums).toBeDefined()
    expect(kept.historyNote).toBeUndefined()
    expect(kept.history).toEqual(shown.history)
    expect(kept.dataset).toEqual(shown.dataset)
    for (const month of months)
      expect(overview(kept, month, months.at(-1)!)).toEqual(overview(shown, month, months.at(-1)!))
  })
})

describe('useLedgerData, the copy after a change of month', () => {
  const months = sortedMonths(big.transactions.map((t) => t.budgetMonth))
  const oldest = months[0]!
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

  it('keeps a month that was read for the month shown, so it is there offline', async () => {
    await online(
      big,
      WINDOWED,
      () => undefined,
      () => true,
    )
    expect(stored()!.ledger.rows.map(([month]) => month)).not.toContain(oldest)
    await online(
      big,
      WINDOWED,
      (data) => act(() => data.viewMonth!(oldest)),
      (record) => record.ledger.rows.some(([month]) => month === oldest),
    )
    expect((await offline(big, WINDOWED)).savedMonths).toContain(oldest)
  })

  it('saves nothing for a month whose rows were already held, nor offline', async () => {
    const source = memorySource(big)
    const hook = renderHook(() => useLedgerData(source, { owner: OWNER, policy: WINDOWED }))
    await waitFor(() => expect(stored()).toBeDefined())
    // The window around the month before the newest reaches one month further back, which is read and kept.
    act(() => hook.result.current.viewMonth!(months.at(-2)!))
    await waitFor(() => expect(stored()!.ledger.rows).toHaveLength(HYDRATED_DATA_MONTHS + 1))
    const first = stored()!.savedAt
    await settle()
    act(() => hook.result.current.viewMonth!(months.at(-1)!))
    await settle()
    expect(stored()!.savedAt).toBe(first)
    hook.unmount()

    setOnline(false)
    const quiet = memorySource(big)
    const kept = renderHook(() => useLedgerData(quiet, { owner: OWNER, policy: WINDOWED }))
    await waitFor(() => expect(kept.result.current.fromCache).toBe(true))
    act(() => kept.result.current.viewMonth!(oldest))
    await settle()
    expect(stored()!.savedAt).toBe(first)
  })
})
