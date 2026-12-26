import { useMemo } from 'react'
import type { Transaction } from '#src/types.ts'
import { formatCents, spendingAgainstLast, type SpendingAgainstLast } from '#src/engine/index.ts'
import { LinearChart, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { formatMoneyAxis } from '../goals/chartTheme'
import {
  CURRENT_COLOR,
  PREVIOUS_COLOR,
  axisDays,
  dayLabels,
  keyOf,
  monthName,
  readingAt,
  type KeyEntry,
} from './monthReading'
import { MONTH_CHART_HEIGHT } from './monthChartSize'
import styles from './monthOpening.module.css'

/** The page scrolls from the chart, and a slide along it, a hold or a tap reads it, as on Goals. */
const READ_BY_TOUCH = { scrollThrough: true } as const

function seriesOf(data: SpendingAgainstLast): ChartSeries[] {
  const { current, previous } = data
  const last = current.runningCents.length - 1
  const own: ChartSeries[] = [{ id: 'current', color: CURRENT_COLOR, values: current.runningCents, width: 2.5 }]
  // Where a line that stops short has got to; on the first day of a month it is all there is of it. One that reaches the
  // border of the screen ends there, where a dot would be cut in half.
  if (last < axisDays(data) - 1)
    own.push({
      id: 'reached',
      color: CURRENT_COLOR,
      values: [],
      kind: 'scatter',
      points: [{ xIndex: last, value: current.runningCents[last]! }],
    })
  return previous
    ? [{ id: 'previous', color: PREVIOUS_COLOR, values: previous.runningCents, dashed: true, width: 2 }, ...own]
    : own
}

function Key({ entry, dashed = false }: { entry: KeyEntry; dashed?: boolean }) {
  const format = useMoneyFormat()
  return (
    <li>
      <span className={dashed ? styles.dashedLine : styles.line} aria-hidden="true" />
      {entry.label} <strong>{formatCents(entry.cents, format)}</strong>
    </li>
  )
}

export interface MonthChartProps {
  /** Every row of the month, and every row of the one before it or none: what is given is drawn as the whole month. */
  transactions: Transaction[]
  month: string
  rolloverDay: number
}

/** The month's spending day by day, over the month before it, from one border of the screen to the other. */
export function MonthChart({ transactions, month, rolloverDay }: MonthChartProps) {
  const format = useMoneyFormat()
  const today = todayIso()
  // Counted as the Dashboard's own Expenses figure is: with the card charges whose statement is still to be paid.
  const data = useMemo(
    () => spendingAgainstLast(transactions, { month, today, rolloverDay, includeForecast: true }),
    [transactions, month, today, rolloverDay],
  )
  const series = useMemo(() => seriesOf(data), [data])
  const labels = useMemo(() => dayLabels(data, rolloverDay), [data, rolloverDay])
  const { current, previous } = data
  const key = keyOf(data)
  const before = previous ? `, against ${monthName(previous.month)}` : ''
  return (
    <>
      <ul className={styles.key}>
        <Key entry={key.current} />
        {key.previous ? <Key entry={key.previous} dashed /> : null}
      </ul>
      <LinearChart
        // Another month is another chart: a day read on the last one is not kept.
        key={month}
        height={MONTH_CHART_HEIGHT}
        series={series}
        places={axisDays(data)}
        xLabels={labels}
        formatValue={(v, step) => formatMoneyAxis(v, format, step)}
        ariaLabel={`Spending by day in ${monthName(month)}${before}`}
        tooltip={(day) => readingAt(data, day, rolloverDay, format)}
        dockBelow={false}
        oneLine
        grid="quiet"
        topAtGridline
        edgeToEdge
        focus={READ_BY_TOUCH}
      />
      {data.phase === 'open' && current.laterCents !== 0 ? (
        <p className={styles.note}>{formatCents(current.laterCents, format)} of it is dated later this month.</p>
      ) : null}
    </>
  )
}
