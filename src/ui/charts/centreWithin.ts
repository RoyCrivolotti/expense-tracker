/** Roughly what a character of an 11px label takes, on the wide side, so a label is never cut for being measured short. */
const CHAR_PX = 6.8

/** The centre nearest to `x` at which `text` stays between `left` and `right`. */
export function centreWithin(
  x: number,
  text: string,
  { left, right }: { left: number; right: number },
): number {
  const half = (text.length * CHAR_PX) / 2
  return Math.max(left + half, Math.min(right - half, x))
}
