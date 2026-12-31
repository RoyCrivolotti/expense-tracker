import type { ScatterPoint } from './linearScale'
import type { ChartGeometry } from './linearChartGeometry'
import { ReadingDot } from './chartDataLayers'
import { placeExtremeLabels, RING_RADIUS, type Extremes } from './extremes'
import styles from './charts.module.css'

/** The highest and the lowest reading of one line, to mark on the chart; see `extremesOf`. */
export interface ChartExtremeMarks extends Extremes {
  /** The colour of the line the two readings are on. */
  color: string
  /** How a figure is written after "High" and "Low". */
  format: (value: number) => string
}

const WORDS = { high: 'High', low: 'Low' } as const

/**
 * A ring round the highest and the lowest reading of a line, and each one's figure. While a place is being read the
 * figures step back, since the crosshair and the pressed dots would run through them and the card states the values;
 * the rings stay.
 *
 * Each marked reading's dot is drawn again inside its ring, over every line: where two lines share a point, or nearly,
 * the one drawn later covers the other's dot, and the ring would stand round the wrong line's.
 */
export function ChartExtremes({
  extremes,
  readings,
  geo,
  active,
}: {
  extremes: ChartExtremeMarks | undefined
  /** The readings the chart draws as dots, a list a line, which a label keeps off where it can. */
  readings: readonly (readonly ScatterPoint[])[]
  geo: Pick<ChartGeometry, 'xForIndex' | 'scaleY' | 'textLeft' | 'textRight' | 'padTop' | 'innerH'>
  active: number | null
}) {
  if (!extremes) return null
  const mark = (which: 'high' | 'low') => {
    const reading = extremes[which]
    const figure = extremes.format(reading.value)
    const at = { x: geo.xForIndex(reading.xIndex), y: geo.scaleY(reading.value) }
    return { which, figure, at, text: `${WORDS[which]} ${figure}` }
  }
  const marks = [mark('high'), mark('low')] as const
  const lines = readings.map((line) => line.map((r) => ({ x: geo.xForIndex(r.xIndex), y: geo.scaleY(r.value) })))
  const labels = placeExtremeLabels(
    marks[0],
    marks[1],
    { left: geo.textLeft, right: geo.textRight, top: 0, bottom: geo.padTop + geo.innerH },
    { dots: lines.flat(), lines },
  )
  return (
    <g data-chart-extremes>
      {marks.map(({ which, figure, at }) => (
        <g key={which} data-extreme={which}>
          <ReadingDot x={at.x} y={at.y} color={extremes.color} className={styles.extremeDot} />
          <circle
            cx={at.x}
            cy={at.y}
            r={RING_RADIUS}
            className={styles.extremeRing}
            style={{ stroke: extremes.color }}
          />
          {active == null ? (
            <text
              x={labels[which].x}
              y={labels[which].y}
              textAnchor={labels[which].anchor}
              className={styles.extremeLabel}
            >
              <tspan className={styles.extremeWord}>{WORDS[which]} </tspan>
              {figure}
            </text>
          ) : null}
        </g>
      ))}
    </g>
  )
}
