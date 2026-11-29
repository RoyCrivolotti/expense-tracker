import { useMemo } from 'react'
import type { ExpenseModel } from '../useExpenseData'
import { sumsOf } from '../modelSums'
import type { MonthOverview } from '#src/engine/index.ts'
import { computeYearlyOverview } from '#src/engine/index.ts'
import { LedgerTable, type LedgerColumn } from './LedgerTable'
import { sum, useMoneyCells } from './cells'
import styles from './analytics.module.css'

/** Per-month flows plus the cumulative cash / investment / net-worth trajectory. */
export function YearlyOverviewTable({ model }: { model: ExpenseModel }) {
  const { money, moneyAlways } = useMoneyCells()
  const sums = sumsOf(model)
  const rows = useMemo(() => computeYearlyOverview(sums.transactions, sums.settings), [sums])
  const columns: LedgerColumn<MonthOverview>[] = [
    { label: 'Income', value: (r) => money(r.incomeCents), cls: () => styles.pos },
    { label: 'Actual', value: (r) => money(r.actualExpensesCents) },
    { label: 'Forecast', value: (r) => money(r.forecastExpensesCents), cls: () => styles.muted },
    { label: 'Invested', value: (r) => money(r.investmentsCents) },
    {
      label: 'Net saving',
      value: (r) => moneyAlways(r.netSavingCents),
      cls: (r) => (r.netSavingCents < 0 ? styles.neg : styles.pos),
    },
    { label: 'Expected cash', value: (r) => moneyAlways(r.expectedCashCents) },
    { label: 'Investments', value: (r) => moneyAlways(r.investmentBalanceCents) },
    { label: 'Net worth', value: (r) => moneyAlways(r.netWorthCents) },
  ]
  if (rows.length === 0) return null
  const totals = [
    money(sum(rows, (r) => r.incomeCents)),
    money(sum(rows, (r) => r.actualExpensesCents)),
    money(sum(rows, (r) => r.forecastExpensesCents)),
    money(sum(rows, (r) => r.investmentsCents)),
    moneyAlways(sum(rows, (r) => r.netSavingCents)),
    '',
    '',
    '',
  ]
  return <LedgerTable rows={rows} columns={columns} totals={totals} />
}
