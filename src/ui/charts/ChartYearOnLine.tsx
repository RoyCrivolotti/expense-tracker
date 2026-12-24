import { PAD } from './linearChartGeometry'
import styles from './charts.module.css'

/** How far the label may reach left of the plot: past it, it would cover the top tick's figure. */
const LEFT_REACH = 4

/**
 * The year pointed at, written on its line just above the plot, for a chart read in a list beside it rather than in a
 * tooltip. It is centred on the line, and slides along it to stay whole at either end of the axis: the bounds are
 * given in pixels and its own width is the percentage, so nothing is measured and any text size fits. A screen reader
 * hears the year from the caller's list, so the label is hidden from it.
 */
export function ChartYearOnLine({
  text,
  x,
  plotTop,
  width,
}: {
  text: string | null
  /** The line's x, in the chart's CSS pixels. */
  x: number
  /** Where the plot starts, below the svg's top edge. */
  plotTop: number
  /** The chart's width: the label's right edge stays inside it. */
  width: number
}) {
  if (text === null) return null
  const furthestLeft = PAD.left - LEFT_REACH - x
  const furthestRight = width - x
  return (
    <span
      className={styles.yearOnLine}
      style={{
        left: x,
        top: `calc(var(--chart-wrap-top) + ${plotTop}px)`,
        transform: `translate(clamp(${furthestLeft}px, -50%, calc(${furthestRight}px - 100%)), -100%)`,
      }}
      aria-hidden="true"
    >
      {text}
    </span>
  )
}
