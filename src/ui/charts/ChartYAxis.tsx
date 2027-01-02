import { formatCentsCompact } from '#src/engine/money.ts'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { CHART_W, PAD, yAt } from './chartLayout'
import { AMOUNT_GAP } from './useAmountRoom'
import styles from './charts.module.css'

interface Props {
  maxVal: number
  ticks: number[]
  innerH: number
  /** Where the plot starts, with its amounts left of it (`useAmountRoom`). */
  left: number
  /** Gridlines drawn without their amount, where a figure of the chart's own stands in its place. */
  unlabelled?: ReadonlySet<number> | undefined
}

export function ChartYAxis({ maxVal, ticks, innerH, left, unlabelled }: Props) {
  const format = useMoneyFormat()
  const x1 = CHART_W - PAD.right
  const baseline = PAD.top + innerH

  return (
    <>
      <line x1={left} x2={x1} y1={baseline} y2={baseline} className={styles.axisLine} />
      {ticks.map((t) => {
        const y = yAt(t, maxVal, innerH)
        return (
          <g key={t}>
            <line x1={left} x2={x1} y1={y} y2={y} className={styles.gridLine} />
            {unlabelled?.has(t) ? null : (
              <text
                x={left - AMOUNT_GAP}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
                className={styles.yLabel}
                data-amount
              >
                {formatCentsCompact(t, format)}
              </text>
            )}
          </g>
        )
      })}
    </>
  )
}
