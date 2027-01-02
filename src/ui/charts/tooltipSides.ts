import { PANEL_GAP } from './screenBand'

export type TooltipSide = 'above' | 'below'

/**
 * How much more room the other side must have than staying takes before a panel changes side: so a chart near the top,
 * where the room above is about what the panel needs, does not send it from one side to the other as the page moves.
 */
export const SIDE_MARGIN = 8

/** How much less the other side must cut off, in pixels, before a panel that no longer fits swaps to it. */
const FLIP_MARGIN = 24

/** The side with more room; above when they are equal, which keeps a thumb off the panel. */
export function pickSide(room: { above: number; below: number }): TooltipSide {
  return room.above >= room.below ? 'above' : 'below'
}

/** How much of a panel of height `need` a side would cut off. */
function clipped(
  room: number,
  need: number,
): number {
  return Math.max(0, need - room)
}

/**
 * How tall the panel should be drawn on the side it settled on: `null` while it already fits (the
 * ordinary case, drawn at its natural height), or a cap when it does not, so it scrolls its own
 * rows instead of being drawn over the header or tab bar. The cap never goes below `floor`, even
 * where that still clips a little: a title-only sliver is worse than a small scrollable box.
 */
export function capHeight(
  roomForSide: number,
  need: number,
  floor: number,
  gap = PANEL_GAP,
): number | null {
  const available = roomForSide - gap
  if (need <= available) return null
  return Math.min(need, Math.max(floor, available))
}

/**
 * The side a panel of height `need` should be on, given the side it is on now. A panel that
 * still fits stays where it is. One that no longer fits moves to the other side, but only if
 * that is clearly better, so it does not swap back and forth as the page moves through the
 * middle. When neither side has room the panel is cut off somewhere: the top counts double,
 * since that is where the title is, so a chart in the middle of a short screen gets its panel
 * below it with its last rows under the tab bar, not its title under the header. With no side
 * yet, the one that cuts less, and the one with more room when they cut the same.
 */
export function chooseSide(
  current: TooltipSide | null,
  room: { above: number; below: number },
  need: number,
): TooltipSide {
  const cost = { above: clipped(room.above, need) * 2, below: clipped(room.below, need) }
  if (current === null) {
    if (cost.above === cost.below) return pickSide(room)
    return cost.above < cost.below ? 'above' : 'below'
  }
  const other: TooltipSide = current === 'above' ? 'below' : 'above'
  return cost[other] + FLIP_MARGIN < cost[current] ? other : current
}

/**
 * The side for a panel that keeps above its chart, for a chart whose own list is below it, under the hand: above, capped
 * to scroll its rows where it does not fit (`capHeight`), for as long as above has room for the least a panel is shrunk
 * to. Below only where not even that fits above and below has more room, since a panel cut to a sliver under the header
 * says nothing. It is never hidden.
 */
export function sideKeepingAbove(
  room: { above: number; below: number },
  need: number,
  floor: number,
  gap = PANEL_GAP,
  current: TooltipSide | null = null,
): TooltipSide {
  // Once below, above has to find the margin more before the panel goes back to it.
  const margin = current === 'below' ? SIDE_MARGIN : 0
  return room.above - gap >= Math.min(need, floor) + margin || room.above >= room.below + margin ? 'above' : 'below'
}

/**
 * The side for a panel that goes under something of its own below the chart: above while it fits there whole, else below
 * if it does there, and where it must be cut either way, as `sideKeepingAbove` has it. Changing side takes the margin
 * more room than staying does.
 */
export function sideGoingPast(
  room: { above: number; below: number },
  need: number,
  floor: number,
  gap = PANEL_GAP,
  current: TooltipSide | null = null,
): TooltipSide {
  const whole = (side: TooltipSide) =>
    room[side] - gap >= need + (current !== null && current !== side ? SIDE_MARGIN : 0)
  if (whole('above')) return 'above'
  return whole('below') ? 'below' : sideKeepingAbove(room, need, floor, gap, current)
}
