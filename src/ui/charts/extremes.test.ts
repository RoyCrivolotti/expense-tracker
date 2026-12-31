import { describe, expect, it } from 'vitest'
import { EXTREME_LABEL_ROOM, extremesOf, labelSpan, placeExtremeLabels, type LabelBox } from './extremes'

const thousands = (v: number) => `${Math.round(v / 1000)}k`
const at = (
  xIndex: number,
  value: number,
) => ({ xIndex, value })

describe('extremesOf', () => {
  it('finds the highest and the lowest reading, in whatever order they are given', () => {
    const points = [at(3, 464_000), at(0, 430_000), at(1, 405_000), at(2, 441_000)]

    expect(extremesOf(points, thousands)).toEqual({ high: at(3, 464_000), low: at(1, 405_000) })
  })

  it('marks the most recent of two readings that are equal', () => {
    const points = [at(0, 464_000), at(1, 405_000), at(2, 464_000), at(3, 405_000), at(4, 430_000)]

    expect(extremesOf(points, thousands)).toEqual({ high: at(2, 464_000), low: at(3, 405_000) })
  })

  it.each([
    ['below zero', [at(0, -20_000), at(1, -64_000), at(2, -3_000)], at(2, -3_000), at(1, -64_000)],
    ['across zero', [at(0, -5_000), at(1, 0), at(2, 12_000)], at(2, 12_000), at(0, -5_000)],
    [
      'on days between the axis steps',
      [at(0.4, 9_000), at(2.75, 1_000), at(6.1, 4_000)],
      at(0.4, 9_000),
      at(2.75, 1_000),
    ],
    ['two readings', [at(0, 1_000), at(5, 2_000)], at(5, 2_000), at(0, 1_000)],
  ])('reads %s', (_case, points, high, low) => {
    expect(extremesOf(points, thousands)).toEqual({ high, low })
  })

  it('marks nothing when the two figures read the same', () => {
    // 464,100 and 464,400 are both "464k": a High over a Low of the same figure says nothing.
    expect(extremesOf([at(0, 464_100), at(1, 464_400), at(2, 464_250)], thousands)).toBeNull()
    expect(extremesOf([at(0, 464_000), at(1, 464_000)], thousands)).toBeNull()
    // The same readings in a form that tells them apart are marked.
    expect(extremesOf([at(0, 464_100), at(1, 464_400)], String)).toEqual({ high: at(1, 464_400), low: at(0, 464_100) })
  })

  it('marks nothing with one reading or none', () => {
    expect(extremesOf([at(0, 464_000)], thousands)).toBeNull()
    expect(extremesOf([], thousands)).toBeNull()
  })
})

const meet = (
  a: LabelBox,
  b: LabelBox,
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
/** What a ring takes round its reading, stroke included. */
const ring = ({ x, y }: { x: number; y: number }): LabelBox => ({
  left: x - 8.25,
  right: x + 8.25,
  top: y - 8.25,
  bottom: y + 8.25,
})

const dotsOnly = (dots: { x: number; y: number }[]) => ({ dots, lines: [] })

describe('placeExtremeLabels', () => {
  // A phone's plot: 22px of room over it for the high's label, the months under it.
  const plot: LabelBox = { left: 56, right: 300, top: 0, bottom: 158 }
  const high = (
    x: number,
    y: number,
    text = 'High 464k €',
  ) => ({ text, at: { x, y } })
  const low = (
    x: number,
    y: number,
    text = 'Low 405k €',
  ) => ({ text, at: { x, y } })

  it("puts the high's label over its ring and the low's under it, centred on the reading", () => {
    expect(placeExtremeLabels(high(120, 60), low(220, 110), plot)).toEqual({
      high: { x: 120, y: 48, anchor: 'middle' },
      low: { x: 220, y: 129, anchor: 'middle' },
    })
  })

  it('moves a label in whole at the first and the last reading', () => {
    const placed = placeExtremeLabels(high(plot.right, 60), low(plot.left, 110), plot)

    expect(labelSpan('High 464k €', placed.high).right).toBeCloseTo(plot.right)
    expect(labelSpan('Low 405k €', placed.low).left).toBeCloseTo(plot.left)
    expect([placed.high.y, placed.low.y]).toEqual([48, 129])
  })

  it('goes beside the ring where its own side has no room, on the side that has', () => {
    // One pixel short of the room a label over the reading takes, and of the room one under it takes.
    const tight = placeExtremeLabels(high(100, EXTREME_LABEL_ROOM - 1), low(100, plot.bottom - 21), plot)
    expect(tight.high).toEqual({ x: 111, y: EXTREME_LABEL_ROOM + 3, anchor: 'start' })
    expect(tight.low).toEqual({ x: 111, y: plot.bottom - 17, anchor: 'start' })

    const atTheRight = placeExtremeLabels(high(280, 10), low(280, 150), plot)
    expect(atTheRight.high).toEqual({ x: 269, y: 14, anchor: 'end' })
    expect(atTheRight.low).toEqual({ x: 269, y: 154, anchor: 'end' })
  })

  it('keeps its own side with exactly the room it needs', () => {
    const placed = placeExtremeLabels(high(100, EXTREME_LABEL_ROOM), low(100, plot.bottom - 22), plot)

    expect([placed.high.anchor, placed.low.anchor]).toEqual(['middle', 'middle'])
  })

  it('takes its own side when the scale lands a hair over the top of the plot', () => {
    // What a fitted axis gives for its highest value: 22 less a rounding error, not 22.
    const placed = placeExtremeLabels(high(100, EXTREME_LABEL_ROOM - 1e-9), low(100, 80), plot)

    expect(placed.high.anchor).toBe('middle')
  })

  it("keeps a figure off another line's dot where it has a free place", () => {
    const marks = [high(120, 40), low(180, 100)] as const
    // The same check-in on the line under it: right where the low's label would go.
    const under = { x: 180, y: 118 }
    const right = { x: 200, y: 101 }
    const left = { x: 160, y: 99 }
    const over = { x: 180, y: 84 }

    expect(placeExtremeLabels(...marks, plot).low).toEqual({ x: 180, y: 119, anchor: 'middle' })
    expect(placeExtremeLabels(...marks, plot, dotsOnly([under])).low).toEqual({ x: 191, y: 104, anchor: 'start' })
    expect(placeExtremeLabels(...marks, plot, dotsOnly([under, right])).low).toEqual({ x: 169, y: 104, anchor: 'end' })
    expect(placeExtremeLabels(...marks, plot, dotsOnly([under, right, left])).low).toEqual({
      x: 180,
      y: 88,
      anchor: 'middle',
    })
    // Nowhere free: its own side again, the first of the places that cover one dot.
    expect(placeExtremeLabels(...marks, plot, dotsOnly([under, right, left, over])).low).toEqual({
      x: 180,
      y: 119,
      anchor: 'middle',
    })
    // Two dots under it and one at each other place: beside it, the first of those that cover one.
    const crowded = [under, { x: 190, y: 120 }, right, left, over]
    expect(placeExtremeLabels(...marks, plot, dotsOnly(crowded)).low).toEqual({
      x: 191,
      y: 104,
      anchor: 'start',
    })
  })

  it('stands the two one over the other where that hides fewer dots than any place round the rings', () => {
    // Net worth held to the foot of the plot by a line far over it: neighbours level with each ring, nothing over them.
    const marks = [high(220, 140), low(178, 146)] as const
    const line = [94, 136, 178, 220, 262].map((x, i) => ({ x, y: [143, 142, 146, 140, 141][i]! }))

    expect(placeExtremeLabels(...marks, plot, dotsOnly(line))).toEqual({
      high: { x: 220, y: 115, anchor: 'middle' },
      low: { x: 178, y: 128, anchor: 'middle' },
    })
    // Not with the low far under the high: its label would be far from its ring, so it stays beside it, on a dot.
    const apart = [high(220, 60), low(178, 146)] as const
    expect(
      placeExtremeLabels(
        ...apart,
        plot,
        dotsOnly([
          { x: 136, y: 146 },
          { x: 220, y: 146 },
          { x: 178, y: 130 },
        ]),
      ).low,
    ).toEqual({
      x: 189,
      y: 150,
      anchor: 'start',
    })
    // Without the neighbours each label has a place of its own.
    expect(placeExtremeLabels(...marks, plot)).toEqual({
      high: { x: 220, y: 128, anchor: 'middle' },
      low: { x: 167, y: 150, anchor: 'end' },
    })
  })

  it('keeps a figure off a line where it has a place clear of every line', () => {
    // The low at the foot of a wide plot, on a line that is nearly level: beside the ring is on the line.
    const wide: LabelBox = { left: 56, right: 1100, top: 0, bottom: 158 }
    const marks = [high(900, 140), low(700, 150)] as const
    const level = [
      { x: 300, y: 148 },
      { x: 500, y: 147 },
      { x: 700, y: 150 },
      { x: 900, y: 140 },
      { x: 1100, y: 142 },
    ]

    expect(placeExtremeLabels(...marks, wide, { dots: level, lines: [level] }).low).toEqual({
      x: 700,
      y: 138,
      anchor: 'middle',
    })
    expect(placeExtremeLabels(...marks, wide, dotsOnly(level)).low).toEqual({ x: 711, y: 154, anchor: 'start' })
    // A line through the figure is the lesser fault: with a dot over the ring too, the figure goes beside it again.
    const dotOver = { dots: [...level, { x: 700, y: 132 }], lines: [level] }
    expect(placeExtremeLabels(...marks, wide, dotOver).low).toEqual({ x: 711, y: 154, anchor: 'start' })
  })

  it('counts a line only where it runs through the figure, not where it ends at the ring or passes by', () => {
    const marks = [high(120, 40), low(180, 100)] as const
    // Up to the low from the left and on from it to the right, steeply: over the places beside the ring, clear of the one under it.
    const steep = [
      { x: 150, y: 30 },
      { x: 180, y: 100 },
      { x: 210, y: 30 },
    ]

    expect(placeExtremeLabels(...marks, plot, { dots: [], lines: [steep] }).low).toEqual({
      x: 180,
      y: 119,
      anchor: 'middle',
    })
    // A level line 3px under the figure's foot, and an upright one 1px past its end: neither touches it.
    const passing = [
      [
        { x: 100, y: 125 },
        { x: 260, y: 125 },
      ],
      [
        { x: 215, y: 60 },
        { x: 215, y: 150 },
      ],
    ]
    expect(placeExtremeLabels(...marks, plot, { dots: [], lines: passing }).low).toEqual({
      x: 180,
      y: 119,
      anchor: 'middle',
    })
    // The same two moved onto it: the figure goes beside the ring, to the left, where neither runs.
    const through = [
      [
        { x: 100, y: 115 },
        { x: 260, y: 115 },
      ],
      [
        { x: 205, y: 60 },
        { x: 205, y: 150 },
      ],
    ]
    expect(placeExtremeLabels(...marks, plot, { dots: [], lines: through }).low).toEqual({
      x: 169,
      y: 104,
      anchor: 'end',
    })
  })

  it("never puts a label on the other reading's ring", () => {
    // The low at the foot of the plot with the high next to it: beside the low is where the high's ring is, and
    // over the low too.
    const marks = [high(140, 148), low(100, 153)] as const
    const placed = placeExtremeLabels(...marks, plot)

    expect(placed).toEqual({ high: { x: 140, y: 123, anchor: 'middle' }, low: { x: 100, y: 136, anchor: 'middle' } })
    for (const span of [labelSpan(marks[0].text, placed.high), labelSpan(marks[1].text, placed.low)]) {
      expect(meet(span, ring(marks[0].at)) || meet(span, ring(marks[1].at))).toBe(false)
    }
    // With the high elsewhere the low's label goes beside it, which here lies on that ring.
    const alone = placeExtremeLabels(high(250, 30), marks[1], plot).low
    expect(alone).toEqual({ x: 111, y: 157, anchor: 'start' })
    expect(meet(labelSpan(marks[1].text, alone), ring(marks[0].at))).toBe(true)
  })

  it('stands the two one over the other, clear of both rings, where a narrow plot leaves no other place', () => {
    const narrow: LabelBox = { left: 56, right: 240, top: 0, bottom: 158 }
    // Both at the foot, in the middle, with figures too long to fit beside a reading.
    const foot = [high(132, 142, 'High -123,40M €'), low(148, 150, 'Low -123,45M €')] as const
    expect(placeExtremeLabels(...foot, narrow)).toEqual({
      high: { x: 132, y: 117, anchor: 'middle' },
      low: { x: 148, y: 130, anchor: 'middle' },
    })
    // And both at the top: under the lower ring.
    const top = [high(148, 8, 'High -123,40M €'), low(132, 16, 'Low -123,45M €')] as const
    expect(placeExtremeLabels(...top, narrow)).toEqual({
      high: { x: 148, y: 35, anchor: 'middle' },
      low: { x: 132, y: 48, anchor: 'middle' },
    })
  })

  // A test per width: all four in one came near the time limit on a slow runner.
  it.each([240, 300, 398, 1100])(
    'never leaves the plot, lets the two labels meet or covers a ring, wherever the two readings are, to %i',
    (right) => {
      const range = (
        from: number,
        to: number,
        step: number,
      ) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)
      const faults: string[] = []
      const box: LabelBox = { left: 56, right, top: 0, bottom: 158 }
      // The foot of a label beside a reading may hang a few px under the plot, over the months' margin.
      const inside = (r: LabelBox) =>
        r.left >= box.left - 0.01 && r.right <= right + 0.01 && r.top >= 0 && r.bottom <= box.bottom + 8
      const xs = range(box.left, right, (right - box.left) / 8)
      // A dot at every place a label could want, to show that keeping off dots never costs one of the rules.
      const dots = xs.map((x, i) => ({ x, y: 30 + ((i * 37) % 120) }))
      // The high is never drawn under the low; the plot starts 22px down, which is the room this chart asks for.
      const pairs = xs.flatMap((xh) =>
        xs.flatMap((xl) =>
          range(EXTREME_LABEL_ROOM, box.bottom, 9).flatMap((yh) =>
            range(yh + 1, box.bottom, 9).map((yl) => ({ xh, yh, xl, yl })),
          ),
        ),
      )
      /** Both labels whole, apart, off both rings and no further than 30px from their own. */
      const sound = (
        marks: readonly [ReturnType<typeof high>, ReturnType<typeof low>],
        pair: ReturnType<typeof placeExtremeLabels>,
      ) => {
        const spans = [labelSpan(marks[0].text, pair.high), labelSpan(marks[1].text, pair.low)] as const
        const rings = [ring(marks[0].at), ring(marks[1].at)] as const
        const onRing = spans.some((span) => rings.some((r) => meet(span, r)))
        const far = spans.some((span, i) => span.bottom < rings[i]!.top - 30 || span.top > rings[i]!.bottom + 30)
        return spans.every(inside) && !meet(...spans) && !onRing && !far
      }
      for (const figure of ['9 €', '464k €', '1,24M €', '-123,45M €']) {
        const failed = pairs.filter(({ xh, yh, xl, yl }) => {
          const marks = [high(xh, yh, `High ${figure}`), low(xl, yl, `Low ${figure}`)] as const
          return (
            !sound(marks, placeExtremeLabels(...marks, box)) ||
            !sound(marks, placeExtremeLabels(...marks, box, { dots, lines: [dots] }))
          )
        })
        faults.push(...failed.map(({ xh, yh, xl, yl }) => `${figure} to ${right}: ${xh},${yh} ${xl},${yl}`))
      }

      expect(faults).toEqual([])
    },
  )
})
