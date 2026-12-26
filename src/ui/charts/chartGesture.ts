/**
 * What a finger that lands on a chart in a page means. The page has to scroll from the chart, and the chart has to be
 * read by sliding along it, so a touch is one or the other, decided once and kept until the finger lifts:
 *
 * - `edge`: it began within `EDGE_PX` of the screen's left or right border, where the phone has gestures of its own
 *   (back). Still for `HOLD_MS`, or lifted, it reads the place at that end, as it would further in.
 * - `system`: one of those that moved `SLOP_PX` or more, any way. The phone or the page has it and the chart does not.
 * - `scroll`: it moved `SLOP_PX` or more, steeper than about 48 degrees. The page has it and no year is picked.
 * - `read`: it moved `SLOP_PX` or more flatter than that, or stayed within it for `HOLD_MS`. The year follows the finger
 *   wherever it goes, and the page is held still.
 * - `undecided`: neither yet. Lifted here it is a tap, which picks the year under it.
 *
 * A browser told `touch-action: pan-y` draws its own line at 45 degrees. The chart's is a little past it, so there is no
 * angle that neither takes; where both would, the chart has it, since it refuses the browser first. The slop is under the 10px or more a browser waits for before it scrolls, so a slide is claimed before that.
 */
export type TouchIntent = 'edge' | 'system' | 'undecided' | 'scroll' | 'read'

export const EDGE_PX = 20
export const SLOP_PX = 8
export const HOLD_MS = 250
/** The least a finger moves sideways for each px up or down, to be reading. */
const SIDEWAYS = 0.9

interface Point {
  x: number
  y: number
}

/** What a touch that lands at `x` starts as, on a screen `screenWidth` wide. */
export function intentAtStart(
  x: number,
  screenWidth: number,
): TouchIntent {
  return x < EDGE_PX || x > screenWidth - EDGE_PX ? 'edge' : 'undecided'
}

/** Whether a touch may still turn out to be a tap or a hold. */
export function isOpen(intent: TouchIntent): boolean {
  return intent === 'edge' || intent === 'undecided'
}

/** What a touch means once it has moved from `from` to `to`. Decided, it stays so. */
export function intentAfterMove(
  intent: TouchIntent,
  from: Point,
  to: Point,
): TouchIntent {
  if (!isOpen(intent)) return intent
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  if (Math.hypot(dx, dy) < SLOP_PX) return intent
  if (intent === 'edge') return 'system'
  return dx >= dy * SIDEWAYS ? 'read' : 'scroll'
}

/** How far from the border a finger still reads the chart's very end. A thumb's centre seldom lands nearer than this. */
const END_PX = 28
/** How far in from the border the chart reads ahead of the finger, to make up for that. */
const EASE_PX = 84

/** How far from the border the place read is, for a finger `distance` from it. */
function readFrom(distance: number): number {
  if (distance >= EASE_PX) return distance
  return Math.max(0, ((distance - END_PX) * EASE_PX) / (EASE_PX - END_PX))
}

/**
 * Where on the chart a finger at `x` reads. Under it across the middle; within `EASE_PX` of a border a little nearer to
 * the border than the finger is, reaching it `END_PX` in, so the first and last places of a chart that runs to the
 * screen's borders, which have half the room of the others, are the easiest to touch and not the hardest.
 */
export function readAt(
  x: number,
  chart: { left: number; right: number },
  screenWidth: number,
): number {
  if (chart.left < EDGE_PX && x < EASE_PX) return Math.max(chart.left, readFrom(x))
  if (chart.right > screenWidth - EDGE_PX && x > screenWidth - EASE_PX)
    return Math.min(chart.right, screenWidth - readFrom(screenWidth - x))
  return x
}
