import { describe, expect, it } from 'vitest'
import { nearestIndex } from './useChartFocus'
import { EDGE_PX, intentAfterMove, intentAtStart, readAt, SLOP_PX } from './chartGesture'

const WIDTH = 375
const at = (
  degrees: number,
  distance: number,
) => ({
  x: 100 + distance * Math.cos((degrees * Math.PI) / 180),
  y: 100 + distance * Math.sin((degrees * Math.PI) / 180),
})
const FROM = { x: 100, y: 100 }

describe('a touch that lands on a chart in a page', () => {
  it('is told apart in the strip at either border from one further in', () => {
    expect([0, 5, 15, EDGE_PX - 0.5].map((x) => intentAtStart(x, WIDTH))).toEqual(Array(4).fill('edge'))
    expect([WIDTH, WIDTH - 5, WIDTH - 19.5].map((x) => intentAtStart(x, WIDTH))).toEqual(Array(3).fill('edge'))
    expect([EDGE_PX, 180, WIDTH - EDGE_PX].map((x) => intentAtStart(x, WIDTH))).toEqual(Array(3).fill('undecided'))
  })

  it('means nothing until it has moved past the slop, whatever its angle', () => {
    for (const angle of [0, 30, 45, 60, 90])
      expect(intentAfterMove('undecided', FROM, at(angle, SLOP_PX - 0.1))).toBe('undecided')
  })

  it('is the phone’s once it moves from the strip, whichever way, and not before', () => {
    expect(intentAfterMove('edge', FROM, at(0, SLOP_PX - 0.1))).toBe('edge')
    for (const angle of [0, 45, 90, 180, -90]) expect(intentAfterMove('edge', FROM, at(angle, 9))).toBe('system')
  })

  it('reads when it moves flatter than 48 degrees and scrolls the page when steeper, in all four directions', () => {
    for (const quarter of [0, 180]) {
      for (const angle of [0, 30, 45, 47, -30, -47])
        expect(intentAfterMove('undecided', FROM, at(quarter + angle, SLOP_PX + 0.1)), `${quarter + angle}`).toBe(
          'read',
        )
      for (const angle of [49, 60, 90, -49, -60, -90])
        expect(intentAfterMove('undecided', FROM, at(quarter + angle, SLOP_PX + 0.1)), `${quarter + angle}`).toBe(
          'scroll',
        )
    }
  })

  it('reads at exactly 45 degrees, where a browser may take neither side', () => {
    expect(intentAfterMove('undecided', FROM, { x: 110, y: 110 })).toBe('read')
  })

  it('stays what it was decided to be, wherever the finger goes next', () => {
    expect(intentAfterMove('read', FROM, at(90, 200))).toBe('read')
    expect(intentAfterMove('scroll', FROM, at(0, 200))).toBe('scroll')
    expect(intentAfterMove('system', FROM, at(0, 200))).toBe('system')
  })
})

describe('where on the chart a finger reads', () => {
  const edge = { left: 0, right: WIDTH }

  it('reaches both ends of a chart that runs to the borders before the finger is in the system’s strip', () => {
    expect(readAt(EDGE_PX, edge, WIDTH)).toBe(0)
    expect(readAt(WIDTH - EDGE_PX, edge, WIDTH)).toBe(WIDTH)
    expect(readAt(2, edge, WIDTH)).toBe(0)
    expect(readAt(WIDTH - 2, edge, WIDTH)).toBe(WIDTH)
  })

  it('is under the finger across the middle, and never goes back as the finger goes on', () => {
    expect([84, 187, WIDTH - 84].map((x) => readAt(x, edge, WIDTH))).toEqual([84, 187, WIDTH - 84])
    const read = Array.from({ length: WIDTH + 1 }, (_, x) => readAt(x, edge, WIDTH))
    expect(read.every((x, i) => i === 0 || x >= read[i - 1]!)).toBe(true)
  })

  it('is under the finger everywhere on a chart that stops short of the borders', () => {
    const inset = { left: 40, right: WIDTH - 40 }
    expect([25, 45, 330, 350].map((x) => readAt(x, inset, WIDTH))).toEqual([25, 45, 330, 350])
  })
})

describe('how much of the chart reads each year, for a finger at every px of a plan of 30 years', () => {
  const yearAt = (
    x: number,
    width: number,
  ) => nearestIndex(readAt(x, { left: 0, right: width }, width), 31, (i) => (i / 30) * width)!
  const bandOf = (
    year: number,
    width: number,
  ) => {
    const px = Array.from({ length: width }, (_, x) => x).filter((x) => yearAt(x + 0.5, width) === year)
    return [px[0], px.at(-1)! + 1]
  }

  it.each([
    [375, { 0: [0, 32], 1: [32, 41], 15: [181, 194], 29: [335, 343], 30: [343, 375] }],
    [393, { 0: [0, 32], 1: [32, 41], 15: [190, 203], 29: [352, 361], 30: [361, 393] }],
    [430, { 0: [0, 33], 1: [33, 42], 15: [208, 222], 29: [388, 397], 30: [397, 430] }],
  ])('at %ipx the first and last years have the most', (width, bands) => {
    expect(Object.fromEntries([0, 1, 15, 29, 30].map((year) => [year, bandOf(year, width)]))).toEqual(bands)
    const widths = Array.from({ length: 31 }, (_, year) => bandOf(year, width)).map(([from, to]) => to! - from!)
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(8)
    expect(Math.max(...widths.slice(1, -1))).toBeLessThan(Math.min(widths[0]!, widths[30]!) / 2)
  })

  it.each([375, 393, 430])(
    'a thumb centred 10 to 30px from a border reads the end at %ipx, and at 40 does not',
    (width) => {
      for (const from of [10, 20, 25, 30]) expect([yearAt(from, width), yearAt(width - from, width)]).toEqual([0, 30])
      expect([yearAt(40, width), yearAt(width - 40, width)]).toEqual([1, 29])
    },
  )
})
