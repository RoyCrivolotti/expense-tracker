import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '../domain/data/ledgerParts'
import { HOLD_IN_FULL_ROWS } from '../domain/ledger'
import { makeDataset, makeTransaction } from '../testing/factories'
import { memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { chooseLedger } from './chooseLedger'
import type { ExpenseDataSource } from './dataSource'
import { readLedgerParts } from './ledgerLoader'

const dataset = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })

const serving = (data = dataset) =>
  Object.assign(memorySource(data), { canWrite: false, load: () => Promise.resolve(data) })

afterEach(() => {
  vi.unstubAllGlobals()
})

function setOnline(online: boolean) {
  vi.stubGlobal('navigator', { onLine: online })
}

/** The source the session is given, for a ledger that is opened in parts. */
async function ledgerOf(source: ExpenseDataSource) {
  const chosen = await chooseLedger(source)
  if (chosen === 'fallback' || 'oversizedMonth' in chosen) throw new Error('expected the ledger')
  return chosen.ledger
}

describe('chooseLedger', () => {
  it('hands a source that cannot serve parts to the whole-dataset app without reading anything', async () => {
    const plain: ExpenseDataSource = { canWrite: false, load: () => Promise.resolve(dataset) }
    expect(await chooseLedger(plain)).toBe('fallback')
  })

  it('reads the reference once, and the session that opens from the source it returns does not read it again', async () => {
    const source = serving()
    await readLedgerParts(await ledgerOf(source))
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  it('goes on with the ledger however many rows it has, after one read of the reference', async () => {
    const source = serving()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = async () => ({ ...(await read()), rowCount: HOLD_IN_FULL_ROWS + 1 })
    await ledgerOf(source)
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
  })

  describe('a month of more rows than one request returns', () => {
    const rowsIn = (
      month: string,
      rows: number,
      firstId = 1,
    ) =>
      Array.from({ length: rows }, (_, i) =>
        makeTransaction({ id: firstId + i, date: `${month}-10`, budgetMonth: month }),
      )
    const ledgerWith = (...months: ReturnType<typeof rowsIn>[]) => serving(makeDataset({ transactions: months.flat() }))

    it('is named and the ledger is not opened, after one read of the reference', async () => {
      const source = ledgerWith(rowsIn('2026-09', MAX_ROWS_PER_REQUEST + 1))
      expect(await chooseLedger(source)).toEqual({ oversizedMonth: '2026-09' })
      expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
    })

    it('is the one named when the months around it are small', async () => {
      const source = ledgerWith(
        rowsIn('2026-10', 1, 1),
        rowsIn('2026-09', MAX_ROWS_PER_REQUEST + 1, 10),
        rowsIn('2026-01', 1, 900_000),
      )
      expect(await chooseLedger(source)).toEqual({ oversizedMonth: '2026-09' })
    })

    it('is not a month of exactly that many, nor the same rows spread over months', async () => {
      await ledgerOf(ledgerWith(rowsIn('2026-09', MAX_ROWS_PER_REQUEST)))
      const half = MAX_ROWS_PER_REQUEST / 2 + 1
      await ledgerOf(ledgerWith(rowsIn('2026-09', half), rowsIn('2026-10', half, 10_000)))
    })
  })

  it('goes on with the source as it is when the reference cannot be read, so that the session reads it again', async () => {
    const source = serving()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => Promise.reject(new Error('down'))
    const ledger = await ledgerOf(source)
    source.readReferencePart = read
    source.move('r1')
    expect((await ledger.readReferencePart()).revision).toBe('r1')
  })

  it('reads nothing offline, and goes on with the source as it is', async () => {
    setOnline(false)
    const source = serving()
    expect(await ledgerOf(source)).toBe(source)
    expect(source.calls).toEqual([])
  })
})
