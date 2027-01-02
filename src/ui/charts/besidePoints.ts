import styles from './charts.module.css'
import { RING_REACH } from './extremes'

/** The points a panel is about, all of one reading, in the drawing: how far across it they are, and each one's height. */
export interface ReadingPoints {
  x: number
  heights: readonly number[]
}

/**
 * A panel's size at full width or no wider than its rows (`.tooltipNarrow`), whichever it is drawn at now: a name can wrap
 * in the one and not in the other. `reach` is how far into the chart it comes from either end.
 */
export function sizeAs(
  panel: HTMLElement,
  narrow: boolean,
): { tall: number; reach: number } {
  const drawn = panel.className
  panel.classList.toggle(styles.tooltipNarrow!, narrow)
  panel.classList.remove(styles.tooltipAtRight!)
  const size = { tall: panel.offsetHeight, reach: panel.offsetLeft + panel.offsetWidth }
  panel.className = drawn
  return size
}

/** The side of the points at `x` with the room for a panel that comes `reach` into the chart, or null where neither has. */
export function sideOfPoints(
  width: number,
  reach: number,
  x: number,
): 'left' | 'right' | null {
  if (Math.max(x, width - x) < reach + RING_REACH) return null
  return x > width - x ? 'left' : 'right'
}
