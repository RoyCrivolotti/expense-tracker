import { useMemo } from 'react'
import { priorBudgetMonth, type MonthlyTotals } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { holdsMonth } from '#src/ui/modelSums.ts'
import { ChunkBoundary } from '#src/ui/components/ChunkBoundary.tsx'
import { Money } from '#src/ui/components/Money.tsx'
import { Card, Kpi } from '#src/ui/components/primitives.tsx'
import { MONTH_CHART_HEIGHT } from './monthChartSize'
import { monthChart } from './monthChartChunk'
import styles from './monthOpening.module.css'

interface Props {
  totals: MonthlyTotals | undefined
  model: ExpenseModel
  month: string
}

const ROOM = { minHeight: MONTH_CHART_HEIGHT }

/** What stands where the chart would be, in the same room, so nothing under it moves. */
function InsteadOfChart({ children }: { children: string }) {
  return (
    <p className={styles.instead} style={ROOM}>
      {children}
    </p>
  )
}

function Chart({ model, month }: Omit<Props, 'totals'>) {
  // Only months held whole are drawn. Of the others some rows may be here, and a line of those would be a wrong figure:
  // the month in view then says so, and the month before it has no line and no figure until its rows arrive.
  const rows = useMemo(() => {
    const whole = [month, priorBudgetMonth(month)].filter((m) => holdsMonth(model, m))
    return model.dataset.transactions.filter((t) => whole.includes(t.budgetMonth))
  }, [model, month])
  if (!holdsMonth(model, month))
    return <InsteadOfChart>The days of this month are not on this device yet.</InsteadOfChart>
  return (
    <ChunkBoundary
      loading={<div className={styles.loading} style={ROOM} />}
      fallback={({ press, busy }) => (
        <div className={styles.instead} style={ROOM}>
          <p role="status">The chart did not load.</p>
          <button type="button" className={styles.retry} onClick={press} aria-disabled={busy}>
            Try again
          </button>
        </div>
      )}
    >
      <monthChart.Component transactions={rows} month={month} rolloverDay={model.dataset.settings.budgetRolloverDay} />
    </ChunkBoundary>
  )
}

/**
 * How the Dashboard opens on a phone: what the month has cost, large, on the page itself; the days that made it up, from
 * border to border; and the month's three other figures in a card under them.
 */
export function MonthOpening({ totals, ...rest }: Props) {
  return (
    <>
      <div className={styles.opening}>
        <span className={styles.label}>Expenses</span>
        <Money cents={totals?.expensesCents ?? 0} type="expense" figure className={styles.figure} />
        <Chart {...rest} />
      </div>
      <Card className={styles.others}>
        <Kpi label="Income" cents={totals?.incomeCents ?? 0} type="income" />
        <Kpi label="Net saving" cents={totals?.netSavingCents ?? 0} signed />
        <Kpi label="Invested" cents={totals?.investmentsCents ?? 0} type="investment" />
      </Card>
    </>
  )
}
