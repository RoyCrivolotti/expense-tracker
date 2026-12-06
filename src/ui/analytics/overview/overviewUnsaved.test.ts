/**
 * The Overview on a window's copy, offline, for every month of several ledgers and windows: a card that reads rows of a
 * month the copy has only the totals of says so, and every figure it does show is the one over every row. The rows
 * saved are the window of the newest month, as the copy holds them after a start; the series are the whole history's,
 * as the copy keeps them. One ledger has rows dated a year past the month that is open (instalments ahead), so that
 * the newest window leaves out the months the open month's KPI tiles compare it with.
 */
import { describe, expect, it } from 'vitest'
import type { AnalyticsBasis, AnalyticsPeriod, CompareMode } from '#src/engine/index.ts'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, ledgerFor } from '#src/domain/ledger/index.ts'
import { priorBudgetMonth, shiftBudgetMonth, sortedMonths } from '#src/domain/engine/dates.ts'
import type { ExpenseDataset } from '#src/types.ts'
import { adversarialLedger } from '#src/testing/adversarialLedger.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { LATER, openAt, plain } from '#src/testing/outputContext.ts'
import { randomLedger } from '#src/testing/randomLedger.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { buildLedgerModel, fixedHistoryOf } from '#src/ui/buildLedgerModel.ts'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { buildOverviewData, type OverviewData } from './overviewModel'

const windowOf = (dataMonths: number): HydrationPolicy => ({ fullBelowRows: 0, dataMonths })
const WINDOWED = windowOf(HYDRATED_DATA_MONTHS)
const BASES: AnalyticsBasis[] = ['committed', 'paid']
const PERIODS: Array<[AnalyticsPeriod, CompareMode]> = [
  ['month', 'prevMonth'],
  ['month', 'avg3'],
  ['month', 'prevYear'],
  ['ytd', 'avg3'],
  ['last12', 'prevYear'],
]

/** A ledger up to October 2026, which is open, with a year of monthly investments booked after it. */
function withRowsAhead(): ExpenseDataset {
  const base = syntheticLedger({ months: 30, perMonth: 12, seed: 4, endMonth: '2026-10' })
  const ahead = Array.from({ length: 12 }, (_, i) => {
    const month = shiftBudgetMonth('2026-10', i + 1)
    return makeTransaction({
      id: 900_000 + i,
      date: `${month}-05`,
      budgetMonth: month,
      type: 'investment',
      description: 'Index fund',
      amountCents: 10_000,
    })
  })
  return { ...base, transactions: [...base.transactions, ...ahead] }
}

/** Each ledger, the window it is held in, and the month that is open (the newest unless rows are booked ahead). */
const LEDGERS: Array<[string, ExpenseDataset, number, string | null]> = [
  ['synthetic, 30 months, window of 13', syntheticLedger({ months: 30, perMonth: 12, seed: 4 }), 13, null],
  ['synthetic, 30 months, window of 3', syntheticLedger({ months: 30, perMonth: 12, seed: 4 }), 3, null],
  ['adversarial, window of 13', adversarialLedger(), 13, null],
  ['adversarial, window of 6', adversarialLedger(), 6, null],
  ['random, with gaps and a rollover day, window of 13', randomLedger(11), 13, null],
  ['synthetic, 5 months, window of 13', syntheticLedger({ months: 5, perMonth: 12, seed: 2 }), 13, null],
  ['a year of rows booked ahead of the open month, window of 13', withRowsAhead(), 13, '2026-10'],
]

/** The copy offline: the newest month's window as rows, the rest as totals, and the whole history's series. */
function offlineCopy(
  dataset: ExpenseDataset,
  length: number,
): { copy: ExpenseModel; saved: Set<string>; newest: string } {
  const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
  const newest = months.at(-1)!
  const ledger = ledgerFor(dataset, newest, windowOf(length))
  const saved = new Set(ledger.hydratedMonths)
  const history = fixedHistoryOf(dataset.transactions)
  return { copy: { ...buildLedgerModel(ledger, { window: true, history }), savedMonths: saved }, saved, newest }
}

/** The figures a card shows, by card. */
const cards = (data: OverviewData) => ({
  kpis: plain(data.kpis),
  baseline: plain(data.baseline),
  fixedCosts: plain(data.fixedCosts),
  unpaid: plain(data.unpaidByMonth),
  allocation: plain(data.allocation),
  pace: plain(data.pace),
  movers: plain(data.movers),
})

/** The months the KPI tiles of an open month compare it with, worked out apart from the app's own rule. */
function compared(
  months: string[],
  month: string,
  period: AnalyticsPeriod,
  compare: CompareMode,
): string[] {
  const yearAgo = shiftBudgetMonth(month, -12)
  if (period !== 'month' || compare === 'prevYear') return months.includes(yearAgo) ? [yearAgo] : []
  const before = months.filter((m) => m < month)
  return compare === 'avg3' ? before.slice(-3) : before.slice(-1)
}

describe.each(LEDGERS)('the Overview offline on a copy of a window, %s', (_name, dataset, length, open) => {
  const { copy, saved, newest } = offlineCopy(dataset, length)
  const whole = buildExpenseModel(dataset)
  const months = copy.months
  const lacks = (month: string) => months.includes(month) && !saved.has(month)

  it('has months with and without saved rows to test', () => {
    expect(months.some(lacks)).toBe(months.length > length)
  })

  /**
   * A month under a clock where every month is closed, each basis and period, and also under the clock where the open
   * month is open for that month and any after it. A month before the open one is closed under both clocks, and nothing
   * read here depends on the day then, so the second clock would only repeat the first.
   */
  const casesOf = (month: string) => {
    const openMonth = open ?? newest
    const clocks = month >= openMonth ? [LATER, openAt(openMonth)] : [LATER]
    return clocks.flatMap((clock) =>
      BASES.flatMap((basis) => PERIODS.map(([period, compare]) => ({ month, period, compare, basis, ...clock }))),
    )
  }

  /** Why a card reading the rows of the month and of `earlier` cannot be shown, worked out apart from the app's own rule. */
  const why = (
    month: string,
    earlier: string[],
  ) => (lacks(month) ? 'month' : earlier.some(lacks) ? 'earlier' : null)

  // A test per month, so that no one test adds up every case of a ledger: the whole sweep runs for seconds on a slow runner.
  it.each(months)(
    'in %s, says which cards read rows the copy lacks, and shows every other figure as over every row',
    (m) => {
      for (const options of casesOf(m)) {
        const { month, period, compare, openMonth } = options
        const shown = buildOverviewData(copy, options)
        const exact = cards(buildOverviewData(whole, options))
        const before = months.filter((m) => m < month).slice(-3)
        const prior = months.includes(priorBudgetMonth(month)) ? [priorBudgetMonth(month)] : []
        const kpis = month === openMonth ? why(month, compared(months, month, period, compare)) : null
        expect(shown.unsaved).toEqual({
          kpis,
          allocation: why(month, []),
          pace: why(month, prior),
          movers: why(month, before),
        })
        const figures = cards(shown)
        const at = JSON.stringify(options)
        for (const card of ['baseline', 'fixedCosts', 'unpaid'] as const)
          expect(figures[card], `${card} ${at}`).toEqual(exact[card])
        if (kpis === null) expect(figures.kpis, `kpis ${at}`).toEqual(exact.kpis)
        if (kpis === 'earlier')
          expect(figures.kpis, `kpis ${at}`).toEqual({ ...(exact.kpis as object), baseline: null })
        for (const card of ['allocation', 'pace', 'movers'] as const)
          if (shown.unsaved[card] === null) expect(figures[card], `${card} ${at}`).toEqual(exact[card])
        const hints = shown.signals.map((signal) => signal.kind)
        if (shown.unsaved.pace) expect(hints).not.toContain('pace')
        if (shown.unsaved.movers) expect(hints).not.toContain('mover')
      }
    },
  )

  if (open)
    it("drops the KPI tiles' comparison, and keeps their figures, when the months they compare with are not saved", () => {
      const shown = casesOf(open)
        .filter((c) => c.openMonth === open)
        .map((c) => buildOverviewData(copy, c))
      expect(shown.map((data) => data.unsaved.kpis)).toContain('earlier')
    })
})

describe('the Overview online, and offline on a ledger held in full', () => {
  it('never says a month is not saved', () => {
    const dataset = adversarialLedger()
    const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
    const online = buildLedgerModel(ledgerFor(dataset, months.at(-1)!, WINDOWED), { window: true })
    for (const model of [online, buildExpenseModel(dataset)])
      for (const month of months) {
        const data = buildOverviewData(model, {
          month,
          period: 'month',
          compare: 'prevMonth',
          basis: 'committed',
          ...openAt(month),
        })
        expect(data.unsaved).toEqual({ kpis: null, allocation: null, pace: null, movers: null })
      }
  })
})
