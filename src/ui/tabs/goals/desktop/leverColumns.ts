/** What one lever needs across, in px: `whole` with its name and figure whole, `least` with the figure whole and the name shortened as far as it may be. */
export interface LeverNeed {
  whole: number
  least: number
}

/**
 * How much of a name has to show for the levers to keep one row. A name cut to an ellipsis still says its whole text in
 * its tooltip and in its field's accessible name, but it has to be told from the others at a glance: at this share
 * "Mortgage rate" is "Mortgage r…", and not the "Mortgage…" that "Mortgage term" would be too.
 */
export const NAME_SHARE = 0.85

/** The room a lever needs for its name (with `star` px beside it) and its figure. */
export function leverNeed(
  name: number,
  star: number,
  figure: number,
): LeverNeed {
  return {
    whole: Math.ceil(Math.max(name + star, figure)),
    least: Math.ceil(Math.max(name * NAME_SHARE + star, figure)),
  }
}

/**
 * The columns that lay the levers in one row `room` px wide, or null where one row would cut a figure, or a name past
 * NAME_SHARE. Every column holds its lever's figure whole. They share the row equally where that leaves each what it
 * needs, a lever that needs more takes it from those with room to spare, and only when all of them together are short
 * do names give way.
 *
 * It reads what the text needs and the room there is, never how the levers are laid out now, so the answer is the same
 * whichever way the window was resized to get here, and cannot go back and forth.
 */
export function rowColumns(
  needs: readonly LeverNeed[],
  room: number,
  gap: number,
): string | null {
  const total = (size: (need: LeverNeed) => number) =>
    needs.reduce((sum, need) => sum + size(need), gap * Math.max(0, needs.length - 1))
  if (total((need) => need.whole) <= room) return needs.map(({ whole }) => `minmax(${whole}px, 1fr)`).join(' ')
  if (total((need) => need.least) <= room)
    return needs.map(({ whole, least }) => `minmax(${least}px, ${whole}fr)`).join(' ')
  return null
}
