import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import type { Transaction } from '#src/types.ts'
import { formatCents, monthsBeforeOver, spendingAgainstLast, typicalSpending } from '#src/engine/index.ts'
import { LinearChart, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { formatMoneyAxis } from '../goals/chartTheme'
import {
  CURRENT_COLOR,
  PREVIOUS_COLOR,
  axisDays,
  comparedName,
  dayLabels,
  keyOf,
  monthName,
  readingAt,
  type KeyEntry,
  type MonthLines,
} from './monthReading'
import { AGAINST_OPTIONS, useChartAgainst } from './chartAgainst'
import { MONTH_CHART_HEIGHT } from './monthChartSize'
import styles from './monthOpening.module.css'

/** The page scrolls from the chart, and a slide along it, a hold or a tap reads it, as on Goals. */
const READ_BY_TOUCH = { scrollThrough: true } as const

function seriesOf(data: MonthLines): ChartSeries[] {
  const { current, compared } = data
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
  return compared
    ? [{ id: 'compared', color: PREVIOUS_COLOR, values: compared.runningCents, dashed: true, width: 2 }, ...own]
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
  /** Every row of each month that is here whole, and no row of any other: what is given is drawn as the whole month. */
  transactions: Transaction[]
  month: string
  /** The first month of the whole ledger, here or not: it may be a part of a month, so it is in no average. */
  firstMonth: string | undefined
  rolloverDay: number
  /** Where on the page the choice of the dashed line goes; null until that place is there. */
  choiceIn: HTMLElement | null
}

/**
 * The month's spending day by day, from one border of the screen to the other, over one dashed line: a typical month,
 * or the month before it where that is chosen or there are too few months to make a typical one.
 */
export function MonthChart({ transactions, month, firstMonth, rolloverDay, choiceIn }: MonthChartProps) {
  const format = useMoneyFormat()
  const today = todayIso()
  const [against, setAgainst] = useChartAgainst()
  const days = useMemo(() => {
    // Counted as the Dashboard's own Expenses figure is: with the card charges whose statement is still to be paid.
    const counted = { rolloverDay, includeForecast: true }
    return {
      ...spendingAgainstLast(transactions, { ...counted, month, today }),
      typical: typicalSpending(transactions, monthsBeforeOver(month, today, firstMonth, rolloverDay), counted),
    }
  }, [transactions, month, today, firstMonth, rolloverDay])
  const { phase, current, previous, typical } = days
  const compared = against === 'average' && typical ? typical : previous
  const data = useMemo<MonthLines>(() => ({ phase, current, compared }), [phase, current, compared])
  const series = useMemo(() => seriesOf(data), [data])
  const labels = useMemo(() => dayLabels(data, rolloverDay), [data, rolloverDay])
  const key = keyOf(data)
  const before = !compared ? '' : `, against ${'months' in compared ? 'the ' : ''}${comparedName(compared)}`
  return (
    <>
      {typical && choiceIn
        ? // Offered only where there is a typical month to draw: without one the line is the month before.
          createPortal(
            <SegmentedControl
              options={AGAINST_OPTIONS}
              value={against}
              onChange={setAgainst}
              ariaLabel="Compare the month with"
            />,
            choiceIn,
          )
        : null}
      <ul className={styles.key}>
        <Key entry={key.current} />
        {key.compared ? <Key entry={key.compared} dashed /> : null}
      </ul>
      <LinearChart
        // Another month is another chart, and so is another line under it: a day read on the last one is not kept.
        key={`${month} ${against}`}
        height={MONTH_CHART_HEIGHT}
        series={series}
        places={axisDays(data)}
        xLabels={labels}
        formatValue={(v, step) => formatMoneyAxis(v, format, step)}
        ariaLabel={`Spending by day in ${monthName(month)}${before}`}
        tooltip={(day) => readingAt(data, day, rolloverDay, format)}
        dockBelow={false}
        lineKeys
        // The card opens over the choice of what the month is set against.
        solidCard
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
