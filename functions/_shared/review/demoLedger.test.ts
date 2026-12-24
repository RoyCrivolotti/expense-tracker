// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseWorkbookCsv } from '#src/domain/data/parseWorkbookCsv.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { DEMO_FIXTURE_TEXT } from './demoFixtureText'
import { demoDataset, fillDemoLedger } from './demoLedger'

const FILE = readFileSync(join(import.meta.dirname, '../../../fixtures/demo-expenses.csv'), 'utf8')
const fromFile = parseWorkbookCsv(FILE)

/** A row as the file has it, without where it falls in time. */
const shape = (t: { description: string; amountCents: number; type: string; categoryId: number; accountId: number }) =>
  `${t.description}|${t.amountCents}|${t.type}|${t.categoryId}|${t.accountId}`

describe('the demo ledger', () => {
  it('is the file, word for word', () => {
    expect(DEMO_FIXTURE_TEXT).toBe(FILE)
  })

  // The file ends in October; the review can come in any month, a leap February's end included.
  const NOWS = [
    '2026-10-31T23:59:00.000Z',
    '2026-12-23T09:00:00.000Z',
    '2027-01-01T00:00:00.000Z',
    '2027-02-28T12:00:00.000Z',
    '2028-02-29T12:00:00.000Z',
    '2028-03-01T00:30:00.000Z',
    '2031-07-15T12:00:00.000Z',
  ]
  it.each(NOWS)('on %s ends in the month it is, with no row after today and every row from the file', (iso) => {
    const now = new Date(iso)
    const today = iso.slice(0, 10)
    const demo = demoDataset(now)
    const months = demo.transactions.map((t) => t.budgetMonth).sort()
    expect(months.at(-1)).toBe(today.slice(0, 7))
    expect(demo.transactions.every((t) => t.date <= today)).toBe(true)
    // A subset of the file's rows, each moved by the same number of months, on its own day or the month's last.
    const left = fromFile.transactions.map(shape)
    for (const t of demo.transactions) {
      const i = left.indexOf(shape(t))
      expect(i, shape(t)).toBeGreaterThanOrEqual(0)
      left.splice(i, 1)
      expect(t.date.slice(0, 7)).toBe(t.budgetMonth)
    }
    expect(demo.transactions.length).toBeGreaterThan(fromFile.transactions.length * 0.85)
    expect(demo.categories).toEqual(fromFile.categories)
    expect(demo.accounts).toEqual(fromFile.accounts)
    expect(demo.settings).toEqual(fromFile.settings)
  })

  it('keeps a row’s day, or the last day of a shorter month', () => {
    const days = (iso: string) => demoDataset(new Date(iso)).transactions.map((t) => Number(t.date.slice(8, 10)))
    const original = fromFile.transactions.map((t) => Number(t.date.slice(8, 10)))
    // Moved by twelve months the days are the file's own; moved into February none passes its end.
    expect(days('2027-10-31T12:00:00.000Z')).toEqual(original)
    const february = demoDataset(new Date('2027-06-30T12:00:00.000Z')).transactions.filter((t) =>
      t.date.startsWith('2027-02'),
    )
    expect(february.length).toBeGreaterThan(0)
    expect(february.every((t) => Number(t.date.slice(8, 10)) <= 28)).toBe(true)
  })

  it('is written once: a second fill writes nothing and says so', async () => {
    const sqlite = migratedDatabase()
    const db = sqliteD1(sqlite)
    const now = new Date('2027-03-10T12:00:00.000Z')
    expect(await fillDemoLedger(db, 'u41', now)).toBe(true)
    const count = () => sqlite.prepare("SELECT COUNT(*) AS n FROM transactions WHERE owner = 'u41'").get()
    const before = count()
    expect(await fillDemoLedger(db, 'u41', now)).toBe(false)
    expect(count()).toEqual(before)
    expect(await fillDemoLedger(db, 'u42', now)).toBe(true)
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM transactions WHERE owner = 'u42'").get()).toEqual(before)
  })
})
