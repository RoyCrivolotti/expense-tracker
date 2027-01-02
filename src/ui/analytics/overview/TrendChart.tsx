import { useCallback, useMemo, useRef } from 'react'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { ChartYAxis } from '#src/ui/charts/ChartYAxis.tsx'
import { CHART_H, CHART_W, PAD, innerSize, yAt } from '#src/ui/charts/chartLayout.ts'
import { useAmountRoom } from '#src/ui/charts/useAmountRoom.ts'
import { useChartFocus } from '#src/ui/charts/useChartFocus.ts'
import { useSvgAnchor } from '#src/ui/charts/useSvgAnchor.ts'
import { ChartHatchDefs } from '../shared/ChartHatchDefs'
import type { TrendModel } from './trendChartModel'
import { Bars, TrendCrosshair, TrendIncome, TrendLegend, TrendRules, TrendTooltip } from './trendChartParts'
import { trendMarks } from './trendExtremes'
import { trendHandlers } from './trendHandlers'
import chartStyles from '#src/ui/charts/charts.module.css'
import styles from './overview.module.css'

interface Props {
  model: TrendModel
  selectedMonth: string
  /** The month that is not over yet, which is never marked as the lowest. */
  openMonth: string
  onSelectMonth: (month: string) => void
}

/**
 * Spending bars (hatched where a card statement is still unpaid), the income
 * line, the 12-month average spend, and rules at the months with the most and the least
 * spending. Clicking a month moves the page there.
 */
export function TrendChart({ model, selectedMonth, openMonth, onSelectMonth }: Props) {
  const format = useMoneyFormat()
  const { points, avgSpendCents, maxVal, ticks } = model
  const svgRef = useRef<SVGSVGElement>(null)
  const marks = useMemo(() => trendMarks(model, openMonth, format), [model, openMonth, format])
  const left = useAmountRoom(svgRef, marks, PAD.left)
  const { w: innerW, h: innerH } = innerSize(left)
  const groupW = innerW / Math.max(1, points.length)
  const barW = Math.min(18, groupW * 0.6)
  const xForIndex = useCallback((i: number) => left + i * groupW + groupW / 2, [left, groupW])
  const containerRef = useRef<HTMLElement>(null)
  const { active, onKeyDown: focusKeyDown, ...pointerHandlers } = useChartFocus(points.length, xForIndex, containerRef)
  const wrapRef = useRef<HTMLDivElement>(null)
  const focus = active != null ? points[active] : null
  const anchor = useSvgAnchor(svgRef, focus ? xForIndex(active!) : null, focus ? PAD.top : null)

  const { onClick, onKeyDown } = trendHandlers(points, active, xForIndex, onSelectMonth, focusKeyDown)

  if (points.length === 0) return null

  return (
    <figure ref={containerRef} className={chartStyles.figure}>
      <figcaption className={styles.cardSub}>Spending and income, last {points.length} months</figcaption>
      <div ref={wrapRef} className={chartStyles.chartWrap}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className={`${chartStyles.svg} ${styles.trendClickable}`}
          tabIndex={0}
          role="img"
          aria-label={marks.name}
          {...pointerHandlers}
          onKeyDown={onKeyDown}
          onClick={onClick}
        >
          <ChartHatchDefs stroke="var(--exp-expense)" />
          <ChartYAxis maxVal={maxVal} ticks={ticks} innerH={innerH} left={left} unlabelled={marks.covered} />
          <line
            x1={left}
            x2={left + innerW}
            y1={yAt(avgSpendCents, maxVal, innerH)}
            y2={yAt(avgSpendCents, maxVal, innerH)}
            className={styles.trendAvg}
          />
          <Bars
            points={points}
            maxVal={maxVal}
            innerH={innerH}
            barW={barW}
            xForIndex={xForIndex}
            active={active}
            selectedMonth={selectedMonth}
          />
          <TrendRules rules={marks.rules} left={left} format={format} />
          <TrendIncome points={points} xForIndex={xForIndex} maxVal={maxVal} innerH={innerH} />
          {focus && <TrendCrosshair x={xForIndex(active!)} innerH={innerH} />}
        </svg>
        {focus && <TrendTooltip focus={focus} anchor={anchor} wrapRef={wrapRef} format={format} />}
      </div>
      <TrendLegend count={points.length} extremes={marks.legend} />
    </figure>
  )
}
