import { describe, expect, it } from 'vitest'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, isCellRow, ledgerFor } from '../domain/ledger'
import { sortedMonths } from '../domain/engine/dates'
import { adversarialLedger } from '../testing/adversarialLedger'
import { comparable } from '../testing/ledgerSource'
import { randomLedger } from '../testing/randomLedger'
import { syntheticLedger } from '../testing/syntheticLedger'
import { buildExpenseModel } from './buildExpenseModel'
import { isWindow, sumsOf } from './modelSums'
import { buildLedgerModel, fixedHistoryOf } from './buildLedgerModel'

const WINDOWED: HydrationPolicy = { dataMonths: HYDRATED_DATA_MONTHS }
/** A window long enough to hold every month of these ledgers as rows. */
const EVERY_MONTH: HydrationPolicy = { dataMonths: 10_000 }

describe('buildLedgerModel, for a window that holds every month as rows', () => {
  const datasets = [
    syntheticLedger({ months: 30, perMonth: 25, seed: 5 }),
    adversarialLedger(),
    randomLedger(3),
    randomLedger(11),
  ]

  it('is the model buildExpenseModel makes from the whole dataset', () => {
    for (const dataset of datasets) {
      const whole = buildExpenseModel(dataset)
      const model = buildLedgerModel(ledgerFor(dataset, '9999-12', EVERY_MONTH))
      expect(comparable(model.dataset.transactions)).toEqual(comparable(whole.dataset.transactions))
      expect({ ...model.dataset, transactions: [] }).toEqual({ ...whole.dataset, transactions: [] })
      expect(model.months).toEqual(whole.months)
    }
  })

  it('is a window whose sums are the same rows as the dataset', () => {
    const model = buildLedgerModel(ledgerFor(datasets[0]!, '9999-12', EVERY_MONTH))
    expect(isWindow(model)).toBe(true)
    expect(model.history).toBeUndefined()
    expect(sumsOf(model).transactions.some(isCellRow)).toBe(false)
    expect(comparable(sumsOf(model).transactions)).toEqual(comparable(model.dataset.transactions))
  })

  it('looks rows up the way the whole dataset does', () => {
    const dataset = datasets[0]!
    const whole = buildExpenseModel(dataset)
    const model = buildLedgerModel(ledgerFor(dataset, '9999-12', EVERY_MONTH))
    for (const row of dataset.transactions.slice(0, 200)) {
      expect(model.lookup.settlementFor(row.id)?.id).toBe(whole.lookup.settlementFor(row.id)?.id)
      expect(model.lookup.settledBy(row.id).map((t) => t.id)).toEqual(whole.lookup.settledBy(row.id).map((t) => t.id))
    }
    expect(model.descriptionIndex.resolve('Rent')).toEqual(whole.descriptionIndex.resolve('Rent'))
  })
})

describe('buildLedgerModel, for a window whose months are all held as rows', () => {
  const dataset = syntheticLedger({ months: 5, perMonth: 20, seed: 8 })
  const ledger = ledgerFor(dataset, '2031-01', WINDOWED)

  it('is a window, with sums that are the same rows as the dataset', () => {
    expect(ledger.cells).toEqual([])
    const model = buildLedgerModel(ledger)
    expect(isWindow(model)).toBe(true)
    expect(comparable(sumsOf(model).transactions)).toEqual(comparable(model.dataset.transactions))
    expect(comparable(model.dataset.transactions)).toEqual(comparable(dataset.transactions))
  })
})

describe('buildLedgerModel, for a ledger that holds a window', () => {
  const dataset = adversarialLedger()
  const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
  const viewed = months[months.length - 1]!
  const history = fixedHistoryOf(dataset.transactions)
  const model = buildLedgerModel(ledgerFor(dataset, viewed, WINDOWED), { history })

  it('lists only real rows as transactions, and keeps every month in the picker', () => {
    expect(model.dataset.transactions.some(isCellRow)).toBe(false)
    expect(model.dataset.transactions.length).toBeLessThan(dataset.transactions.length)
    expect(model.months).toEqual(buildExpenseModel(dataset).months)
  })

  it('gives the engines that add amounts the real rows and one row per summed cell', () => {
    const sums = sumsOf(model)
    expect(sums).not.toBe(model.dataset)
    expect(sums.transactions.filter(isCellRow).length).toBeGreaterThan(0)
    expect(sums.transactions.filter((t) => !isCellRow(t))).toEqual(model.dataset.transactions)
    expect({ ...sums, transactions: [] }).toEqual({ ...model.dataset, transactions: [] })
  })

  it('carries the series of the whole history it was given', () => {
    expect(model.history).toBe(history)
    expect(history.groups.length).toBeGreaterThan(0)
  })

  it('leaves history out when none is given', () => {
    expect(buildLedgerModel(ledgerFor(dataset, viewed, WINDOWED)).history).toBeUndefined()
  })
})
