/**
 * The Spending view on a window's copy, offline, for every month of three ledgers and every grouping: what reads rows
 * of a month the copy has only the totals of says so, and every figure it does show is the one over every row.
 */
import { describe, expect, it } from 'vitest'
import type { AnalyticsBasis, SpendingGroupBy } from '#src/engine/index.ts'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, ledgerFor } from '#src/domain/ledger/index.ts'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import type { ExpenseDataset } from '#src/types.ts'
import { adversarialLedger } from '#src/testing/adversarialLedger.ts'
import { LATER, openAt, plain } from '#src/testing/outputContext.ts'
import { randomLedger } from '#src/testing/randomLedger.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { buildLedgerModel, fixedHistoryOf } from '#src/ui/buildLedgerModel.ts'
import { spendingDetail, spendingRows, spendingUnsaved } from './spendingModel'

const windowOf = (dataMonths: number): HydrationPolicy => ({ fullBelowRows: 0, dataMonths })
const WINDOWED = windowOf(HYDRATED_DATA_MONTHS)
const BASES: AnalyticsBasis[] = ['committed', 'paid']
const GROUPS: SpendingGroupBy[] = ['category', 'fixedFlexible', 'label', 'description']

/** Each ledger under the window the app holds and under a short one, and one ledger shorter than either. */
const LEDGERS: Array<[string, ExpenseDataset, number]> = [
  ['synthetic, 30 months, window of 13', syntheticLedger({ months: 30, perMonth: 12, seed: 9 }), 13],
  ['synthetic, 30 months, window of 3', syntheticLedger({ months: 30, perMonth: 12, seed: 9 }), 3],
  ['adversarial, window of 13', adversarialLedger(), 13],
  ['adversarial, window of 3', adversarialLedger(), 3],
  ['random, with gaps and a rollover day, window of 6', randomLedger(11), 6],
  ['synthetic, 5 months, window of 13', syntheticLedger({ months: 5, perMonth: 12, seed: 2 }), 13],
]

/**
 * The rows as shown. Rows of equal amount (most often categories with nothing spent that month) may come in another
 * order when the months around are held as totals, which are met in another order than the rows; the list is ranked
 * by amount, so they are compared by key. When the month's rows are not saved the count is not drawn, and when the
 * months before it are not the change is not.
 */
const asShown = (
  rows: ReturnType<typeof spendingRows>,
  counted: boolean,
  compared: boolean,
) =>
  rows
    .map(({ txnCount, avg3Cents, ...row }) => ({
      ...row,
      ...(counted ? { txnCount } : {}),
      ...(compared ? { avg3Cents } : {}),
    }))
    .sort((a, b) => b.currentCents - a.currentCents || a.key.localeCompare(b.key))

describe.each(LEDGERS)('the Spending view offline on a copy of a window, %s', (_name, dataset, length) => {
  const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
  const newest = months.at(-1)!
  const ledger = ledgerFor(dataset, newest, windowOf(length))
  const saved = new Set(ledger.hydratedMonths)
  const copy = {
    ...buildLedgerModel(ledger, { window: true, history: fixedHistoryOf(dataset.transactions) }),
    savedMonths: saved,
  }
  const whole = buildExpenseModel(dataset)
  const lacks = (month: string) => months.includes(month) && !saved.has(month)

  const casesOf = (month: string) =>
    [LATER, openAt(newest)].flatMap((clock) =>
      BASES.flatMap((basis) => GROUPS.map((groupBy) => ({ month, basis, groupBy, ...clock }))),
    )

  // A test per month, so that no one test adds up every case of a ledger.
  it.each(months)(
    'in %s, says which parts read rows the copy lacks, and shows every other figure as over every row',
    (m) => {
      for (const query of casesOf(m)) {
        const { month, groupBy } = query
        const trend = months.filter((m) => m <= month).slice(-12)
        const unsaved = spendingUnsaved(copy, query)
        const at = JSON.stringify(query)
        const open = query.openMonth === month
        const before = months.filter((m) => m < month).slice(-3)
        const category = groupBy === 'category'
        const groups = category ? open && lacks(month) : trend.some(lacks)
        const changes = category && open && !lacks(month) && before.some(lacks)
        expect(unsaved, at).toEqual({ groups, changes, rows: lacks(month) })
        if (unsaved.groups) continue
        const shown = spendingRows(copy, query)
        const exact = spendingRows(whole, query)
        expect(plain(asShown(shown, !unsaved.rows, !unsaved.changes)), at).toEqual(
          plain(asShown(exact, !unsaved.rows, !unsaved.changes)),
        )
        const first = exact[0]
        if (!first) continue
        const detail = (model: typeof whole) =>
          spendingDetail(model, { ...query, months: model.months, key: first.key })
        const { topTransactions, ...figures } = detail(copy)
        const { topTransactions: exactTop, ...exactFigures } = detail(whole)
        expect(plain(figures), at).toEqual(plain(exactFigures))
        if (!unsaved.rows) expect(plain(topTransactions), at).toEqual(plain(exactTop))
      }
    },
  )
})

describe('the Spending view online, and offline on a ledger held in full', () => {
  it('never says a month is not saved', () => {
    const dataset = adversarialLedger()
    const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
    const online = buildLedgerModel(ledgerFor(dataset, months.at(-1)!, WINDOWED), { window: true })
    for (const model of [online, buildExpenseModel(dataset)])
      for (const month of months)
        for (const groupBy of GROUPS)
          expect(spendingUnsaved(model, { month, groupBy, ...openAt(month) })).toEqual({
            groups: false,
            changes: false,
            rows: false,
          })
  })
})
