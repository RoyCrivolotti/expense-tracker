import type { ChartGeometry } from './linearChartGeometry'
import { centreWithin } from './centreWithin'
import styles from './charts.module.css'

/** Between a gridline and the bottom of the label that stands on it, in px. */
const LABEL_LIFT = 5

/**
 * The amounts of a chart drawn edge to edge, which has no margin to write them in: each stands on its gridline at the
 * left, over the lines, with a halo in the page's colour. Zero is left out where it is the bottom of the plot: the
 * lines start there, and the years under it say it is the floor.
 */
export function ChartEdgeValueLabels({
  geo,
  formatValue,
}: {
  geo: Pick<ChartGeometry, 'ticks' | 'tickStep' | 'scaleY' | 'textLeft'>
  formatValue: (
    v: number,
    step: number,
  ) => string
}) {
  return (
    <>
      {geo.ticks
        .filter((t) => !(t === 0 && t === geo.ticks[0]))
        .map((t) => (
          <text
            key={t}
            x={geo.textLeft}
            y={geo.scaleY(t) - LABEL_LIFT}
            className={`${styles.yLabel} ${styles.edgeLabel}`}
          >
            {formatValue(t, geo.tickStep)}
          </text>
        ))}
    </>
  )
}

/** X axis labels at the chart baseline; pass '' to skip an index. */
export function ChartXLabels({
  labels,
  geo,
  y,
}: {
  labels: string[]
  geo: Pick<ChartGeometry, 'xForIndex' | 'edgeToEdge' | 'textLeft' | 'textRight'>
  y: number
}) {
  const { xForIndex } = geo
  // On a plot that reaches the screen's borders a label near an end is moved in, whole.
  const within = geo.edgeToEdge ? { left: geo.textLeft, right: geo.textRight } : null
  return (
    <>
      {labels.map((label, i) =>
        label ? (
          <text
            key={`${label}-${i}`}
            x={within ? centreWithin(xForIndex(i), label, within) : xForIndex(i)}
            y={y}
            // The end labels sit on the plot's edges; centred there, half of each
            // would fall outside the SVG.
            textAnchor={within ? 'middle' : i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}
            className={styles.axisLabel}
          >
            {label}
          </text>
        ) : null,
      )}
    </>
  )
}
