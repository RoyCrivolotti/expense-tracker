import { describe, expect, it } from 'vitest'
import { assembleRows, byApiOrder, ledgerFor } from '../domain/ledger'
import { comparable } from '../testing/ledgerSource'
import { csvDataSource, loadDemoDataset } from './csvDataSource'
import { loadLedger } from './ledgerLoader'

describe('csvDataSource, ledger parts', () => {
  it('reads a ledger whose window holds every row of the dataset it loads', async () => {
    const dataset = await loadDemoDataset()
    const loaded = await loadLedger(csvDataSource)
    expect(loaded.rowCount).toBe(dataset.transactions.length)
    expect(loaded.ledger.cells).toEqual([])
    const newest = loaded.ledger.hydratedMonths.at(-1)!
    expect(comparable(assembleRows(loaded.ledger).real)).toEqual(
      comparable(assembleRows(ledgerFor(dataset, newest)).real),
    )
    expect(assembleRows(loaded.ledger).real).toHaveLength(dataset.transactions.length)
  })

  it('names the same revision every time, because the fixture never changes', async () => {
    const first = await csvDataSource.readReferencePart()
    const second = await csvDataSource.readReferencePart()
    expect(first.revision).toBe(second.revision)
  })

  it('lists the rows in the order the API returns them, as the server does', async () => {
    const { transactions } = await loadDemoDataset()
    expect(transactions).toEqual([...transactions].sort(byApiOrder))
    const parts = await csvDataSource.readMonthsPart({ from: '2026-01', to: '2026-12' })
    const inRange = transactions.filter((t) => t.budgetMonth >= '2026-01' && t.budgetMonth <= '2026-12')
    expect(parts.transactions.map((t) => t.id)).toEqual(inRange.map((t) => t.id))
  })
})
