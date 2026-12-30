import { useMemo, type RefObject } from 'react'
import { formatCents, type MoneyFormat } from '#src/engine/index.ts'
import { formatCentsCompact } from '#src/engine/money.ts'
import { ChartTooltip } from '#src/ui/charts/ChartTooltip.tsx'
import { CHART_H, CHART_W, PAD, monthLabel, yAt } from '#src/ui/charts/chartLayout.ts'
import { UNPAID_FILL } from '../shared/ChartHatchDefs'
import type { TrendPoint } from './trendChartModel'
import type { TrendRule } from './trendExtremes'
import chartStyles from '#src/ui/charts/charts.module.css'
import styles from './overview.module.css'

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
              {monthLabel(p.month)}
            </text>
          </g>
        )
      })}
    </>
  )
}

/** The most characters of a rule's figure the axis' margin holds at its own size, and the width longer ones are held to. */
const FIGURE_CHARS = 8
const FIGURE_WIDTH = PAD.left - 10

/** A longer figure (six digits and up) is drawn a little narrower, so its first digit is not cut off. */
function fitted(figure: string) {
  return figure.length > FIGURE_CHARS ? ({ textLength: FIGURE_WIDTH, lengthAdjust: 'spacingAndGlyphs' } as const) : {}
}

/** A rule across the plot at the highest and at the lowest month's spending, with its figure among the axis' amounts where it fits. */
export function TrendRules({ rules, format }: { rules: readonly TrendRule[]; format: MoneyFormat }) {
  return (
    <>
      {rules.map((r) => (
        <g key={r.which} data-trend-extreme={r.which}>
          <line x1={PAD.left} x2={CHART_W - PAD.right} y1={r.y} y2={r.y} className={styles.trendExtreme} />
          {r.labelY != null && (
            <text
              x={PAD.left - 8}
              y={r.labelY}
              textAnchor="end"
              dominantBaseline="middle"
              className={styles.trendExtremeLabel}
              {...fitted(formatCentsCompact(r.cents, format))}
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
