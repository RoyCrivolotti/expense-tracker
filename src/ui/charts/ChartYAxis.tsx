import { formatCentsCompact } from '#src/engine/money.ts'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { CHART_W, PAD, yAt } from './chartLayout'
import styles from './charts.module.css'

interface Props {
  maxVal: number
  ticks: number[]
  innerH: number
  /** Gridlines drawn without their amount, where a figure of the chart's own stands in its place. */
  unlabelled?: ReadonlySet<number> | undefined
}

export function ChartYAxis({ maxVal, ticks, innerH, unlabelled }: Props) {
  const format = useMoneyFormat()
  const x0 = PAD.left
  const x1 = CHART_W - PAD.right
  const baseline = PAD.top + innerH

  return (
    <>
      <line x1={x0} x2={x1} y1={baseline} y2={baseline} className={styles.axisLine} />
      {ticks.map((t) => {
        const y = yAt(t, maxVal, innerH)
        return (
          <g key={t}>
            <line x1={x0} x2={x1} y1={y} y2={y} className={styles.gridLine} />
            {unlabelled?.has(t) ? null : (
              <text x={x0 - 8} y={y} textAnchor="end" dominantBaseline="middle" className={styles.yLabel}>
                {formatCentsCompact(t, format)}
              </text>
            )}
          </g>
        )
      })}
    </>
  )
}
