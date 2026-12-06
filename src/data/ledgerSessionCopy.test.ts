import { describe, expect, it } from 'vitest'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy } from '../domain/ledger'
import { sortedMonths } from '../domain/engine/dates'
import { seriesFromTransactions } from '../domain/engine/recurringSeries'
import type { Transaction } from '../domain/types'
import { patchAfterTransactionCreate, patchAfterTransactionUpdate } from '../ui/datasetPatches'
import { adversarialLedger } from '../testing/adversarialLedger'
import { makeTransaction } from '../testing/factories'
import { memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { LedgerSession } from './ledgerSession'

const WINDOWED: HydrationPolicy = { fullBelowRows: 0, dataMonths: HYDRATED_DATA_MONTHS }
const dataset = adversarialLedger()
const newest = sortedMonths(dataset.transactions.map((t) => t.budgetMonth)).at(-1)!
const flush = () => new Promise((resolve) => setTimeout(resolve, 5))
const everySeries = seriesFromTransactions(dataset.transactions)

const charge = (
  id: number,
  month: number,
): Transaction =>
  makeTransaction({
    id,
    description: 'Cloud backup',
    date: `2026-0${month}-04`,
    budgetMonth: `2026-0${month}`,
    amountCents: 900,
  })

async function open(
  source = memorySource(dataset),
  policy = WINDOWED,
) {
  const session = new LedgerSession(source, { policy })
  await session.open()
  return { session, source }
}

/** A session whose series were read, as a screen that uses them makes it do. */
async function withSeries() {
  const opened = await open()
  opened.session.watchSeries()
  await flush()
  return opened
}

describe('LedgerSession.copy, what to keep on the device', () => {
  it('has the rows and the month shown, and no series until a screen has had them read', async () => {
    const { session } = await open()
    const copy = session.copy()!
    expect(copy.held).toBe(session.getState().held)
    expect(copy.viewed).toBe(newest)
    expect(copy.series).toBeNull()
  })

  it('has the series once they are read under the revision the rows were read under', async () => {
    const { session } = await withSeries()
    expect(session.copy()!.series).toEqual(everySeries)
  })

  it('has none while the series were read under a revision the rows were not, and the series of both once they agree', async () => {
    const { session, source } = await open()
    source.move('r1')
    const seen: Array<unknown> = []
    source.before = (call) => {
      if (call === 'reference') seen.push(session.copy()!.series)
    }
    session.watchSeries()
    await flush()
    expect(session.getState().series).not.toBeNull()
    expect(seen).toEqual([null])
    expect(session.copy()!.series).toEqual(everySeries)
  })

  it('has none after a write that could change a series, until they are read again', async () => {
    const { session, source } = await withSeries()
    const added = [charge(900_001, 1), charge(900_002, 2), charge(900_003, 3)]
    source.dataset = { ...dataset, transactions: [...dataset.transactions, ...added] }
    session.patch((d) => added.reduce(patchAfterTransactionCreate, d))
    expect(session.copy()!.series).toBeNull()
  })

  it('has none after a write that leaves every series alone, since the rows are no longer at a known revision', async () => {
    const { session } = await withSeries()
    session.patch((d) => patchAfterTransactionUpdate(d, { ...d.transactions[0]!, notes: 'noted' }))
    expect(session.getState().series).toEqual(everySeries)
    expect(session.copy()!.series).toBeNull()
  })

  it('has no series for a ledger held in full, whose rows are the series', async () => {
    const small = syntheticLedger({ months: 12, perMonth: 10, seed: 1 })
    const { session } = await open(memorySource(small), { fullBelowRows: 100_000, dataMonths: HYDRATED_DATA_MONTHS })
    session.watchSeries()
    await flush()
    expect(session.copy()!.series).toBeNull()
  })

  it('is nothing before anything is held, and while what is held is a copy', async () => {
    const empty = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    expect(empty.copy()).toBeNull()
    const { session } = await withSeries()
    const restored = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    restored.restore(session.getState().held!, newest, everySeries)
    expect(restored.copy()).toBeNull()
  })
})

describe('LedgerSession.restore, with the series kept in a copy', () => {
  async function restored() {
    const { session: first } = await withSeries()
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    session.restore(first.getState().held!, newest, everySeries)
    return { session, source }
  }

  it('shows them, and reads nothing for a screen that uses them', async () => {
    const { session, source } = await restored()
    expect(session.getState()).toMatchObject({ offline: true, series: everySeries, seriesFailed: false })
    session.watchSeries()
    await flush()
    expect(source.calls).toEqual([])
  })

  it('keeps them as read across a refresh that finds the ledger as it was, and keeps them in the next copy', async () => {
    const { session, source } = await restored()
    await session.refresh()
    session.watchSeries()
    await flush()
    expect(source.calls).not.toContain('series')
    expect(session.copy()!.series).toEqual(everySeries)
  })

  it('reads them again after a refresh that finds the ledger moved, and keeps none in a copy until then', async () => {
    const { session, source } = await restored()
    const added = [charge(900_001, 1), charge(900_002, 2), charge(900_003, 3)]
    source.dataset = { ...dataset, transactions: [...dataset.transactions, ...added] }
    source.move('r1')
    await session.refresh()
    expect(session.copy()!.series).toBeNull()
    session.watchSeries()
    await flush()
    expect(source.calls.filter((c) => c === 'series')).toHaveLength(1)
    expect(session.copy()!.series).toEqual(seriesFromTransactions(source.dataset.transactions))
  })

  it('ignores series handed with a ledger held in full, and with rows at no known revision', async () => {
    const small = syntheticLedger({ months: 12, perMonth: 10, seed: 1 })
    const full = await open(memorySource(small), { fullBelowRows: 100_000, dataMonths: HYDRATED_DATA_MONTHS })
    const session = new LedgerSession(memorySource(small))
    session.restore(full.session.getState().held!, newest, everySeries)
    expect(session.getState().series).toBeNull()

    const { session: windowed } = await withSeries()
    const unknown = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    unknown.restore({ ...windowed.getState().held!, revision: null }, newest, everySeries)
    expect(unknown.getState().series).toBeNull()
  })
})
