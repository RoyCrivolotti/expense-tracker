/**
 * The days the Dashboard's chart draws, for every month of a long ledger held as a window: they are the days every row
 * would give, so the chart asks the server for nothing, and both lines end on the Expenses figures of their months.
 */
import { describe, expect, it } from 'vitest'
import {
  averageMonthlyCents,
  computeMonthlyTotals,
  monthsBeforeOver,
  priorBudgetMonth,
  sortedMonths,
  spendingAgainstLast,
  typicalSpending,
} from '#src/engine/index.ts'
import { HYDRATED_DATA_MONTHS, isCellRow, ledgerFor } from '#src/domain/ledger/index.ts'
import { adversarialLedger } from '#src/testing/adversarialLedger.ts'
import { LATER, openAt } from '#src/testing/outputContext.ts'
import { buildLedgerModel } from '#src/ui/buildLedgerModel.ts'
import { holdsMonth, sumsOf } from '#src/ui/modelSums.ts'

const dataset = adversarialLedger()
const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
const { budgetRolloverDay: rolloverDay } = dataset.settings

function daysOf(
  month: string,
  today: string,
  dataMonths: number,
) {
  const { transactions } = sumsOf(buildLedgerModel(ledgerFor(dataset, month, { dataMonths })))
  const rows = transactions.filter((t) => !isCellRow(t))
  return { transactions, days: spendingAgainstLast(rows, { month, today, rolloverDay, includeForecast: true }) }
}

describe('the days of the Dashboard chart on a window', () => {
  it('are those of every row, for every month, under way and over', () => {
    expect(months.length).toBeGreaterThanOrEqual(50)
    for (const month of months)
      for (const { today } of [LATER, openAt(month)]) {
        const { transactions, days } = daysOf(month, today, HYDRATED_DATA_MONTHS)
        const every = spendingAgainstLast(dataset.transactions, { month, today, rolloverDay, includeForecast: true })
        expect(days, month).toEqual(every)
        const totals = computeMonthlyTotals(transactions, { includeForecast: true })
        expect(days.current.runningCents.at(-1), month).toBe(totals.get(month)?.expensesCents ?? 0)
        expect(days.previous?.runningCents.at(-1), month).toBe(totals.get(priorBudgetMonth(month))?.expensesCents)
      }
  })

  it('would lose the month before in a window of one month', () => {
    const lost = months.filter((month) => {
      const { transactions, days } = daysOf(month, LATER.today, 1)
      const before = transactions.some((t) => t.budgetMonth === priorBudgetMonth(month))
      return before && days.previous === null
    })
    expect(lost.length).toBeGreaterThan(0)
  })
})

/** The typical month the chart draws for `month` from a window of `dataMonths`: of the rows of months held whole. */
function typicalOf(
  month: string,
  today: string,
  dataMonths: number,
) {
  const model = buildLedgerModel(ledgerFor(dataset, month, { dataMonths }))
  const whole = model.dataset.transactions.filter((t) => holdsMonth(model, t.budgetMonth))
  const before = monthsBeforeOver(month, today, model.months[0], rolloverDay)
  return typicalSpending(whole, before, { rolloverDay, includeForecast: true })
}

describe('the typical month of the Dashboard chart on a window', () => {
  it('is that of every row, for every month, and ends on the mean of the Expenses figures', () => {
    const totals = computeMonthlyTotals(dataset.transactions, { includeForecast: true })
    const counts = new Set<number>()
    for (const month of months)
      for (const { today } of [LATER, openAt(month)]) {
        const typical = typicalOf(month, today, HYDRATED_DATA_MONTHS)
        const before = monthsBeforeOver(month, today, months[0], rolloverDay)
        expect(typical, month).toEqual(
          typicalSpending(dataset.transactions, before, { rolloverDay, includeForecast: true }),
        )
        const spent = before.map((m) => totals.get(m)?.expensesCents ?? 0).filter((cents) => cents !== 0)
        counts.add(spent.length)
        expect(typical?.runningCents.at(-1), month).toBe(spent.length < 2 ? undefined : averageMonthlyCents(spent))
      }
    // The ledger's first months have fewer than six before them.
    expect([...counts].sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('would be of fewer months, and not of parts of months, in a window too short for it', () => {
    const fewer = months.filter((month) => {
      const whole = typicalOf(month, LATER.today, HYDRATED_DATA_MONTHS)
      const short = typicalOf(month, LATER.today, 4)
      // What a short window does have is whole: the months it averages are among those the long one does.
      for (const m of short?.months ?? []) expect(whole!.months).toContain(m)
      return (short?.months.length ?? 0) < (whole?.months.length ?? 0)
    })
    expect(fewer.length).toBeGreaterThan(0)
  })
})
