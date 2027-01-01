import type { ScatterPoint } from './linearScale'

export interface Extremes {
  high: ScatterPoint
  low: ScatterPoint
}

/**
 * The highest and the lowest of a line's readings, the most recent of each where a value repeats. Null where the two
 * read the same in the chart's own short form: "High 464k €" over "Low 464k €" marks nothing.
 */
export function extremesOf(
  points: readonly ScatterPoint[],
  format: (value: number) => string,
): Extremes | null {
  const ordered = [...points].sort((a, b) => a.xIndex - b.xIndex)
  let high = ordered[0]
  let low = ordered[0]
  if (!high || !low) return null
  for (const p of ordered) {
    if (p.value >= high.value) high = p
    if (p.value <= low.value) low = p
  }
  return format(high.value) === format(low.value) ? null : { high, low }
}

/** The ring round a marked reading, a little clear of its dot. */
export const RING_RADIUS = 7.5
/** What a ring takes round its reading with its stroke, and a check-in's dot with its own. */
export const RING_REACH = RING_RADIUS + 0.75
const DOT_REACH = 5.5
/** Roughly what a character of the 11px label takes, on the wide side, so a label is never placed as if it were shorter. */
const CHAR_PX = 6.8
/** From the reading down to the label's baseline when it sits over the ring, and when it sits under it. */
const ABOVE = 12
const BELOW = 19
/** What the label's letters and their halo take over the baseline, and under it. */
const ASCENT = 10
const DESCENT = 3
/** What a scale's arithmetic may be out by, in px, so a place with exactly the room it needs is not turned down. */
const ROUNDING = 0.01
/** From the reading to the label's near end when it sits beside the ring. */
const BESIDE = 11
/** From the reading down to the baseline of a label beside it, which centres its letters on the ring. */
const BESIDE_DROP = 4

/** How far apart, down the plot, two readings may be for their labels to stand one over the other: past it one label would be far from its ring. */
const STACK_REACH = 2 * (ASCENT + DESCENT)

/** The room over the plot that a label over a reading on its top edge needs to be whole. */
export const EXTREME_LABEL_ROOM = ABOVE + ASCENT

export interface LabelBox {
  left: number
  right: number
  top: number
  bottom: number
}

export interface PlacedLabel {
  x: number
  y: number
  anchor: 'start' | 'middle' | 'end'
}

interface Point {
  x: number
  y: number
}

/** A reading to mark: its place in the drawing and the words of its label. */
export interface Marked {
  text: string
  at: Point
}

/** The box a placed label's letters and halo take. */
export function labelSpan(
  text: string,
  label: PlacedLabel,
): LabelBox {
  const width = text.length * CHAR_PX
  const left = label.anchor === 'middle' ? label.x - width / 2 : label.anchor === 'start' ? label.x : label.x - width
  return { left, right: left + width, top: label.y - ASCENT, bottom: label.y + DESCENT }
}

function meet(
  a: LabelBox,
  b: LabelBox,
): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** Whether the stroke from `a` to `b` runs through the box. */
function crosses(
  box: LabelBox,
  a: Point,
  b: Point,
): boolean {
  let enter = 0
  let leave = 1
  const axes = [
    [b.x - a.x, box.left - a.x, box.right - a.x],
    [b.y - a.y, box.top - a.y, box.bottom - a.y],
  ] as const
  for (const [run, near, far] of axes) {
    if (run === 0 && (near >= 0 || far <= 0)) return false
    if (run === 0) continue
    enter = Math.max(enter, Math.min(near / run, far / run))
    leave = Math.min(leave, Math.max(near / run, far / run))
  }
  return enter < leave
}

function around(
  { x, y }: Point,
  reach: number,
): LabelBox {
  return { left: x - reach, right: x + reach, top: y - reach, bottom: y + reach }
}

/** The label centred on its reading, moved in whole where the plot's side would cut it. */
function centred(
  { text, at }: Marked,
  y: number,
  box: LabelBox,
): PlacedLabel {
  const half = (text.length * CHAR_PX) / 2
  return { x: Math.max(box.left + half, Math.min(box.right - half, at.x)), y, anchor: 'middle' }
}

/**
 * Where a label may go, best first: on its own side of the ring (the high's over it, the low's under it), beside
 * the ring to the right and to the left, and on the other side of the ring. Only the places where it is whole inside
 * the plot; one beside a reading at the foot of the plot may hang a few pixels into the margin under it.
 */
function candidates(
  mark: Marked,
  side: 'above' | 'below',
  box: LabelBox,
): PlacedLabel[] {
  const { x, y } = mark.at
  const over = centred(mark, y - ABOVE, box)
  const under = centred(mark, y + BELOW, box)
  const beside: PlacedLabel[] = [
    { x: x + BESIDE, y: y + BESIDE_DROP, anchor: 'start' },
    { x: x - BESIDE, y: y + BESIDE_DROP, anchor: 'end' },
  ]
  const places = side === 'above' ? [over, ...beside, under] : [under, ...beside, over]
  return places.filter((place) => {
    const span = labelSpan(mark.text, place)
    const floor = place.anchor === 'middle' ? box.bottom : Infinity
    return (
      span.left >= box.left - ROUNDING &&
      span.right <= box.right + ROUNDING &&
      span.top >= box.top - ROUNDING &&
      span.bottom <= floor + ROUNDING
    )
  })
}

interface Pair {
  high: PlacedLabel
  low: PlacedLabel
}

/**
 * Both labels one over the other, the high's on top, clear of both rings: over the upper ring where the readings
 * are in the lower half of the plot, under the lower ring otherwise. For two readings so close that the places
 * round each ring are taken by the other reading.
 */
function stacked(
  high: Marked,
  low: Marked,
  box: LabelBox,
): Pair {
  const line = ASCENT + DESCENT
  const up = high.at.y + low.at.y > box.top + box.bottom
  const lowY = up ? high.at.y - ABOVE : low.at.y + BELOW + line
  return { high: centred(high, lowY - line, box), low: centred(low, lowY, box) }
}

/** What the chart draws that a label keeps off where it can: its dots, and the lines that join them, each as its points in order. */
export interface Drawn {
  dots: readonly Point[]
  lines: readonly (readonly Point[])[]
}

/** A dot under a figure hides a reading; a line through one only strikes it, and its halo keeps it readable. */
const DOT_COST = 10

/** How much of the drawing a label in `span` lies on. */
function costOf(
  span: LabelBox,
  { dots, lines }: Drawn,
): number {
  const hidden = dots.filter((dot) => meet(span, around(dot, DOT_REACH))).length
  const struck = lines.reduce(
    (sum, line) => sum + line.filter((point, i) => i > 0 && crosses(span, line[i - 1]!, point)).length,
    0,
  )
  return hidden * DOT_COST + struck
}

/**
 * Each label at one of its own places, lying on neither ring and not on the other label: of those pairs, the one
 * that lies on the least of the drawing, and the earliest of equals, so each label is as near its own side as that
 * allows.
 */
function bestOfPlaces(
  high: Marked,
  low: Marked,
  box: LabelBox,
  covered: (span: LabelBox) => number,
): (Pair & { cost: number }) | null {
  const highRing = around(high.at, RING_REACH)
  const lowRing = around(low.at, RING_REACH)
  let best: (Pair & { cost: number }) | null = null
  for (const h of candidates(high, 'above', box)) {
    const highSpan = labelSpan(high.text, h)
    if (meet(highSpan, lowRing)) continue
    for (const l of candidates(low, 'below', box)) {
      const lowSpan = labelSpan(low.text, l)
      if (meet(lowSpan, highRing) || meet(lowSpan, highSpan)) continue
      const cost = covered(highSpan) + covered(lowSpan)
      if (!best || cost < best.cost) best = { high: h, low: l, cost }
    }
  }
  return best
}

/**
 * Where the two labels go: each at the best of its own places that lies on no dot and no line of the chart. Where
 * every such pair lies on something, the two stand one over the other if that lies on less, is whole inside the plot
 * and leaves each label near its ring, and also where there is no pair at all.
 */
export function placeExtremeLabels(
  high: Marked,
  low: Marked,
  box: LabelBox,
  drawn: Drawn = { dots: [], lines: [] },
): Pair {
  const covered = (span: LabelBox) => costOf(span, drawn)
  const best = bestOfPlaces(high, low, box, covered)
  if (best?.cost === 0) return { high: best.high, low: best.low }
  const stack = stacked(high, low, box)
  if (!best) return stack
  const spans = [labelSpan(high.text, stack.high), labelSpan(low.text, stack.low)]
  const whole = spans.every((span) => span.top >= box.top && span.bottom <= box.bottom)
  const near = low.at.y - high.at.y <= STACK_REACH
  const fewer = spans.reduce((sum, span) => sum + covered(span), 0) < best.cost
  return whole && near && fewer ? stack : { high: best.high, low: best.low }
}
