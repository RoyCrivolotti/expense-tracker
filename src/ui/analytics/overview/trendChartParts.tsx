import { useMemo, type RefObject } from 'react'
import { formatCents, type MoneyFormat } from '#src/engine/index.ts'
import { formatCentsCompact } from '#src/engine/money.ts'
import { AMOUNT_GAP } from '#src/ui/charts/useAmountRoom.ts'
import { ChartTooltip } from '#src/ui/charts/ChartTooltip.tsx'
import { CHART_H, CHART_W, PAD, monthLabel, yAt } from '#src/ui/charts/chartLayout.ts'
import { UNPAID_FILL } from '../shared/ChartHatchDefs'
import type { TrendPoint } from './trendChartModel'
import type { TrendRule } from './trendExtremes'
import chartStyles from '#src/ui/charts/charts.module.css'
import styles from './overview.module.css'

/**
 * How far apart the months have to be for each to have its name, in the drawing's units: the widest two side by side take
 * 20.6, and the rest keeps them from reading as one word. Twelve of them have less where the amounts beside the plot are
 * long.
 */
const NAME_ROOM = 22.5

/** What is written under a month's bar: its name, or its initial where the names would run together. */
function monthMark(
  month: string,
  named: boolean,
): string {
  const name = monthLabel(month)
  return named ? name : name.slice(0, 1)
}

export function Bars({
  points,
  maxVal,
  innerH,
  barW,
  xForIndex,
  active,
  selectedMonth,
}: {
  points: TrendPoint[]
  maxVal: number
  innerH: number
  barW: number
  xForIndex: (i: number) => number
  active: number | null
  selectedMonth: string
}) {
  const roomy = xForIndex(1) - xForIndex(0) >= NAME_ROOM
  return (
    <>
      {points.map((p, i) => {
        const x = xForIndex(i) - barW / 2
        const paid = p.spendCents - p.unpaidCents
        const dim = active != null && active !== i
        return (
          <g key={p.month} className={dim ? chartStyles.dimmed : undefined}>
            <rect
              x={x}
              y={yAt(paid, maxVal, innerH)}
              width={barW}
              height={(paid / maxVal) * innerH}
              className={styles.trendSpend}
            />
            {p.unpaidCents > 0 && (
              <rect
                x={x}
                y={yAt(p.spendCents, maxVal, innerH)}
                width={barW}
                height={(p.unpaidCents / maxVal) * innerH}
                fill={UNPAID_FILL}
                className={styles.trendUnpaid}
              />
            )}
            <text
              x={xForIndex(i)}
              y={CHART_H - 8}
              textAnchor="middle"
              className={p.month === selectedMonth ? styles.trendMonthSelected : chartStyles.axisLabel}
            >
              {monthMark(p.month, roomy || p.month === selectedMonth)}
            </text>
          </g>
        )
      })}
    </>
  )
}

/** A rule across the plot at the highest and at the lowest month's spending, with its figure among the axis' amounts where it fits. */
export function TrendRules({
  rules,
  left,
  format,
}: {
  rules: readonly TrendRule[]
  left: number
  format: MoneyFormat
}) {
  return (
    <>
      {rules.map((r) => (
        <g key={r.which} data-trend-extreme={r.which}>
          <line x1={left} x2={CHART_W - PAD.right} y1={r.y} y2={r.y} className={styles.trendExtreme} />
          {r.labelY != null && (
            <text
              x={left - AMOUNT_GAP}
              y={r.labelY}
              textAnchor="end"
              dominantBaseline="middle"
              className={styles.trendExtremeLabel}
              data-amount
            >
              {formatCentsCompact(r.cents, format)}
            </text>
          )}
        </g>
      ))}
    </>
  )
}

export function TrendCrosshair({ x, innerH }: { x: number; innerH: number }) {
  return <line x1={x} x2={x} y1={PAD.top} y2={PAD.top + innerH} className={chartStyles.crosshair} />
}

/** The income line, and the dot that stands for it when there is only one month. */
export function TrendIncome({
  points,
  xForIndex,
  maxVal,
  innerH,
}: {
  points: TrendPoint[]
  xForIndex: (i: number) => number
  maxVal: number
  innerH: number
}) {
  const incomeLine = useMemo(
    () => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xForIndex(i)},${yAt(p.incomeCents, maxVal, innerH)}`).join(' '),
    [points, xForIndex, maxVal, innerH],
  )
  return (
    <>
      <path d={incomeLine} className={styles.trendIncome} />
      {/* One point makes a path of a single "M", which draws nothing. */}
      {points.length === 1 && (
        <circle
          cx={xForIndex(0)}
          cy={yAt(points[0]!.incomeCents, maxVal, innerH)}
          r={4}
          className={styles.trendIncomeDot}
        />
      )}
    </>
  )
}

export function TrendTooltip({
  focus,
  anchor,
  wrapRef,
  format,
}: {
  focus: TrendPoint
  anchor: React.ComponentProps<typeof ChartTooltip>['anchor']
  wrapRef: RefObject<HTMLDivElement | null>
  format: MoneyFormat
}) {
  return (
    <ChartTooltip
      anchor={anchor}
      chart={wrapRef}
      title={monthLabel(focus.month)}
      lines={[
        { label: 'Income', value: formatCents(focus.incomeCents, format), tone: 'income' },
        { label: 'Spent', value: formatCents(focus.spendCents, format), tone: 'expense' },
        ...(focus.unpaidCents > 0 ? [{ label: 'Of it unpaid', value: formatCents(focus.unpaidCents, format) }] : []),
      ]}
    />
  )
}

export function TrendLegend({ count, extremes }: { count: number; extremes: string | null }) {
  return (
    <div className={chartStyles.legend}>
      <span className={chartStyles.legendExpense}>Spent</span>
      <span className={chartStyles.legendIncome}>Income</span>
      <span className={styles.legendAvg}>{count}-month average spend</span>
      {extremes && <span className={styles.legendExtreme}>{extremes}</span>}
      <span className={styles.legendUnpaid}>Hatched: not paid yet</span>
    </div>
  )
}
