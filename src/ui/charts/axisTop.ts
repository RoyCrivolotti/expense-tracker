/** The round figures an axis topped at a gridline may end on, times a power of ten: no rung more than a third above
 * the one under it, so the highest line reaches at least three quarters of the plot. */
const TOP_LADDER = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
/** How far apart its gridlines may be, times a power of ten: the usual steps first, then those some tops need. */
const PREFERRED_STEPS = [1, 2, 2.5, 5]
const ALLOWED_STEPS = [...PREFERRED_STEPS, 1.2, 1.25, 1.5, 3, 4, 6, 7.5, 8]
/** Two labels closer than this share of the plot would touch, at the most a chart's height can ask. */
const MOST_GAP = 0.45

function onLadder(
  value: number,
  ladder: number[],
): boolean {
  const m = value / 10 ** Math.floor(Math.log10(value))
  return ladder.some((rung) => Math.abs(rung - m) < 1e-9 || Math.abs(rung / 10 - m) < 1e-9)
}

/** The largest power of ten every one of `values` is a whole number of, for how precisely their labels are written. */
export function precisionOf(values: number[]): number {
  let unit = 10 ** Math.ceil(Math.log10(Math.max(1, ...values.map(Math.abs))))
  while (unit > 1 && values.some((v) => Math.abs(v / unit - Math.round(v / unit)) > 1e-9)) unit /= 10
  return unit
}

/** The smallest figure on TOP_LADDER at or above `value`, in whole cents, or 0 when there is nothing above zero. */
function rungAtLeast(value: number): number {
  if (value <= 0) return 0
  const exp = Math.floor(Math.log10(value))
  const rung = TOP_LADDER.find((r) => r * 10 ** exp >= value * (1 - 1e-12)) ?? 10
  return wholeCentsAtLeast(rung * 10 ** exp, value)
}

/** `figure` in whole cents, where float maths left it a hair off, and never under `value`. */
function wholeCentsAtLeast(
  figure: number,
  value: number,
): number {
  const whole = Math.round(figure)
  return whole >= value ? whole : Math.ceil(value)
}

/** `value` rounded up to two significant figures (1,8M €, 21k €), in whole cents: within a tenth of it. */
function finelyAtLeast(value: number): number {
  if (value <= 0) return 0
  const unit = Math.max(1, 10 ** (Math.floor(Math.log10(value)) - 1))
  const units = Math.round(value / unit)
  return (units * unit >= value ? units : Math.ceil(value / unit)) * unit
}

/** How far under zero the plot runs for `step`: to the lowest point and no further than a gridline or a finer figure. */
function bottomFor(
  lowest: number,
  step: number,
): number {
  if (lowest <= 0) return 0
  const steps = Math.max(1, Math.round(lowest / step))
  return Math.min(finelyAtLeast(lowest), (steps * step >= lowest ? steps : steps + 1) * step)
}

/** The divisions of `end` to try, best first: the usual steps with a line between, then any allowed step, then none. */
function divisionsOf(
  end: number,
  most: number,
): number[] {
  const all = Array.from({ length: Math.max(1, most) }, (_, i) => Math.max(1, most) - i).filter((d) =>
    Number.isInteger(end / d),
  )
  return [
    ...all.filter((d) => d >= 2 && onLadder(end / d, PREFERRED_STEPS)),
    ...all.filter((d) => onLadder(end / d, ALLOWED_STEPS)),
    1,
  ]
}

/** Gridlines from zero out to `end` (signed) every `step`, each kept only where its label clears the last kept one. */
function linesOut(
  end: number,
  step: number,
  room: number,
  keepEnd: boolean,
): number[] {
  const sign = Math.sign(end)
  const kept: number[] = []
  let last = 0
  for (let v = step; v < Math.abs(end) - 1e-9; v += step) {
    const clearsEnd = !keepEnd || Math.abs(end) - v >= room
    if (v - last >= room && clearsEnd) kept.push(sign * v)
    if (v - last >= room && clearsEnd) last = v
  }
  if (keepEnd || Math.abs(end) - last >= room || Number.isInteger(Math.abs(end) / step)) kept.push(end)
  return kept
}

/**
 * An axis that ends on a labelled gridline at its top: the smallest round figure on TOP_LADDER at or above `max`, with
 * gridlines evenly from zero, as many as `maxLines` allows and preferably the usual steps apart. Zero is always a
 * labelled gridline. Under it the plot runs only as far as the lowest point needs, to a gridline or a finer figure
 * (21k €), labelled where it clears the label above it; a top close over zero is raised until its label clears zero's.
 * `minGap` is the share of the plot's height two labels need between them. The returned `step` is the precision the
 * labels need (1,25M € with 2,50M €, not 1,3M €), which is what a caller's formatter reads it as. The plot never starts
 * above zero: no chart that tops its axis this way fits its domain to the data. With nothing above or under zero, zero
 * is the only gridline.
 */
export function topAtGridlineScale(
  min: number,
  max: number,
  maxLines: number,
  minGap = 0,
): { min: number; max: number; ticks: number[]; step: number } {
  const gap = Math.min(Math.max(0, minGap), MOST_GAP)
  const lowest = Math.max(0, -min)
  const roughDepth = rungAtLeast(lowest)
  if (max <= 0 && lowest === 0) return { min: 0, max: 1, ticks: [0], step: 1 }
  const top = max > 0 ? rungAtLeast(Math.max(max, (gap * finelyAtLeast(lowest)) / (1 - gap))) : 0
  const dominant = Math.max(top, roughDepth)
  const most = Math.max(1, maxLines - 1 - (top > 0 && lowest > 0 ? 1 : 0))
  const spanFor = (step: number) => top + bottomFor(lowest, step)
  const k = divisionsOf(dominant, most).find((d) => dominant / d >= gap * spanFor(dominant / d)) ?? 1
  const step = dominant / k
  const bottom = bottomFor(lowest, step)
  const room = gap * (top + bottom)
  const above = top > 0 ? linesOut(top, step, room, true) : []
  const below = bottom > 0 ? linesOut(-bottom, step, room, false) : []
  const ticks = [...below.reverse(), 0, ...above]
  return { min: -bottom, max: top > 0 ? top : 0, ticks, step: precisionOf(ticks) }
}
