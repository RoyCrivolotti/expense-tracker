/**
 * The days the Dashboard's chart draws, for every month of a long ledger held as a window: they are the days every row
 * would give, so the chart asks the server for nothing, and both lines end on the Expenses figures of their months.
 */
import { describe, expect, it } from 'vitest'
import { computeMonthlyTotals, priorBudgetMonth, sortedMonths, spendingAgainstLast } from '#src/engine/index.ts'
import { HYDRATED_DATA_MONTHS, isCellRow, ledgerFor } from '#src/domain/ledger/index.ts'
import { adversarialLedger } from '#src/testing/adversarialLedger.ts'
import { LATER, openAt } from '#src/testing/outputContext.ts'
import { buildLedgerModel } from '#src/ui/buildLedgerModel.ts'
import { sumsOf } from '#src/ui/modelSums.ts'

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
