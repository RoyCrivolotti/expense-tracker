import { useMemo, useState } from 'react'
import { defaultBudgetMonth, type MonthlyTotals } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { holdsMonth } from '#src/ui/modelSums.ts'
import { ChunkBoundary } from '#src/ui/components/ChunkBoundary.tsx'
import { Money } from '#src/ui/components/Money.tsx'
import { Card, Kpi } from '#src/ui/components/primitives.tsx'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { MONTH_CHART_HEIGHT } from './monthChartSize'
import { monthChart } from './monthChartChunk'
import styles from './monthOpening.module.css'

interface Props {
  totals: MonthlyTotals | undefined
  model: ExpenseModel
  /** The month in view; '' while nothing at all is entered, as there is no month to view. */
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

interface ChartProps extends Omit<Props, 'totals'> {
  choiceIn: HTMLElement | null
}

function Chart({ model, month, choiceIn }: ChartProps) {
  const rolloverDay = model.dataset.settings.budgetRolloverDay
  // Only months held whole are drawn or averaged. Of the others some rows may be here, and a line of those would be a
  // wrong figure: the month in view then says so, and no other month has a line or a part in one until its rows arrive.
  const rows = useMemo(() => {
    const whole = new Map<string, boolean>()
    return model.dataset.transactions.filter(({ budgetMonth }) => {
      if (!whole.has(budgetMonth)) whole.set(budgetMonth, holdsMonth(model, budgetMonth))
      return whole.get(budgetMonth)
    })
  }, [model])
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
      <monthChart.Component
        transactions={rows}
        // With no month to view there are no days to draw, and a line of none ends on no figure: the month under way it is.
        month={month || defaultBudgetMonth(todayIso(), rolloverDay)}
        firstMonth={model.months[0]}
        rolloverDay={rolloverDay}
        choiceIn={choiceIn}
      />
    </ChunkBoundary>
  )
}

/**
 * How the Dashboard opens on a phone: what the month has cost, large, on the page itself; the days that made it up, from
 * border to border; and the month's three other figures in a card under them.
 */
export function MonthOpening({ totals, ...rest }: Props) {
  // Beside the figure is where the chart puts the choice of what it is set against. The choice is the chart's own, so it
  // comes with the chart and is not offered while there is no chart to change.
  const [choiceIn, setChoiceIn] = useState<HTMLElement | null>(null)
  return (
    <>
      <div className={styles.opening}>
        <div className={styles.head}>
          <div className={styles.amount}>
            <span className={styles.label}>Expenses</span>
            <Money cents={totals?.expensesCents ?? 0} type="expense" figure className={styles.figure} />
          </div>
          <div ref={setChoiceIn} className={styles.against} />
        </div>
        <Chart {...rest} choiceIn={choiceIn} />
      </div>
      <Card className={styles.others}>
        <Kpi label="Income" cents={totals?.incomeCents ?? 0} type="income" />
        <Kpi label="Net saving" cents={totals?.netSavingCents ?? 0} signed />
        <Kpi label="Invested" cents={totals?.investmentsCents ?? 0} type="investment" />
      </Card>
    </>
  )
}
