import { describe, expect, it } from 'vitest'
import {
  collectDomain,
  linePath,
  makeScale,
  niceScale,
  sparseLabels,
  spacedRefLines,
  spreadLabels,
  stackAreas,
} from './linearScale'

describe('makeScale', () => {
  it('maps domain endpoints to range endpoints', () => {
    const s = makeScale(0, 10, 100, 0)
    expect(s(0)).toBe(100)
    expect(s(10)).toBe(0)
    expect(s(5)).toBe(50)
  })

  it('does not divide by zero for a flat domain', () => {
    const s = makeScale(5, 5, 0, 100)
    expect(Number.isFinite(s(5))).toBe(true)
  })
})

describe('niceScale', () => {
  it('rounds the range outward to readable ticks', () => {
    const { min, max, ticks } = niceScale(0, 93)
    expect(min).toBe(0)
    expect(max).toBeGreaterThanOrEqual(93)
    expect(ticks[0]).toBe(0)
    expect(ticks.every((t) => t <= max)).toBe(true)
  })

  it('handles negative minimums', () => {
    const { min, max, ticks } = niceScale(-40, 120)
    expect(min).toBeLessThanOrEqual(-40)
    expect(max).toBeGreaterThanOrEqual(120)
    expect(ticks).toContain(0)
  })

  it('stops at the data plus a small margin, not at the next gridline', () => {
    // A peak just over a gridline used to get a whole extra step above it (2.05M under a 3M axis).
    const { max, ticks } = niceScale(0, 2_050_000)
    expect(max).toBeLessThan(2_050_000 * 1.09)
    expect(ticks.every((t) => t <= max)).toBe(true)
    // ...and still takes the gridline when it is close, so a round top stays round.
    expect(niceScale(0, 2_950_000).max).toBe(3_000_000)
  })

  it('leaves at most the margin above the data, and readable ticks, across magnitudes', () => {
    for (const power of [3, 4, 5, 6, 7, 8, 9]) {
      for (let mantissa = 1; mantissa < 10; mantissa += 0.037) {
        const peak = mantissa * 10 ** power
        const { max, ticks } = niceScale(0, peak)
        expect(max).toBeGreaterThanOrEqual(peak)
        expect(max).toBeLessThanOrEqual(peak * 1.081)
        expect(ticks.length).toBeGreaterThanOrEqual(3)
        expect(ticks.length).toBeLessThanOrEqual(7)
      }
    }
  })

  it('holds the tick count to what the height can label, by coarsening the step', () => {
    // Seven ticks on a 76px plot are 12px apart, so the labels touch.
    for (let mantissa = 1; mantissa < 10; mantissa += 0.037) {
      for (const maxTicks of [3, 4, 5]) {
        const { ticks } = niceScale(0, mantissa * 10 ** 7, 5, maxTicks)
        expect(ticks.length).toBeLessThanOrEqual(maxTicks)
        expect(ticks.length).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it('never lists a tick twice, even for a flat or tiny range', () => {
    for (const [min, max] of [
      [100, 100],
      [0, 0],
      [5, 5.4],
      [0, 1],
    ] as const) {
      const { ticks } = niceScale(min, max)
      expect(new Set(ticks).size).toBe(ticks.length)
    }
  })

  it('labels a chart of one value with that value alone, not with a cent above it', () => {
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, ticks: [0], step: 1 })
    // Whole millions need no decimals to be exact; the odd figure needs all of them.
    expect(niceScale(500_000_000, 500_000_000)).toMatchObject({ ticks: [500_000_000], step: 100_000_000 })
    expect(niceScale(-1_234_567, -1_234_567)).toMatchObject({ ticks: [-1_234_567], step: 1 })
  })

  it('keeps the margin below the data as well, when the data goes negative', () => {
    const { min } = niceScale(-1_050_000, 1_000_000)
    expect(min).toBeGreaterThan(-1_050_000 - 2_050_000 * 0.081)
    expect(min).toBeLessThanOrEqual(-1_050_000)
  })
})

describe('collectDomain', () => {
  it('always includes zero and spans values + reference lines', () => {
    const { min, max } = collectDomain([[10, 20], [-5]], [50])
    expect(min).toBe(-5)
    expect(max).toBe(50)
  })

  it('fits the values in view when asked to leave zero out', () => {
    const { min, max } = collectDomain([[1_000_000, 1_060_000]], [], false)
    expect(min).toBe(1_000_000)
    expect(max).toBe(1_060_000)
    expect(collectDomain([[]], [], false)).toEqual({ min: 0, max: 0 })
  })

  it('ignores a non-finite reference line instead of losing the domain to it', () => {
    const { min, max } = collectDomain([[10, 20]], [Infinity])
    expect(min).toBe(0)
    expect(max).toBe(20)

    // The bound that mattered: a scale built from this domain has to map real points
    // to real pixels. Before the filter these came back NaN, which blanked the chart.
    const nice = niceScale(min, max)
    expect(Number.isFinite(nice.min)).toBe(true)
    expect(Number.isFinite(nice.max)).toBe(true)
    expect(makeScale(nice.min, nice.max, 100, 0)(20)).toBeCloseTo(0)
  })

  it('survives a series that is entirely non-finite', () => {
    const { min, max } = collectDomain([[Infinity, NaN]], [])
    expect(min).toBe(0)
    expect(max).toBe(0)
  })
})

describe('stackAreas', () => {
  it('stacks positives upward and negatives downward from zero', () => {
    const [invested, house, mortgage] = stackAreas([[100], [40], [-30]])
    expect(invested).toEqual({ lo: [0], hi: [100] })
    expect(house).toEqual({ lo: [100], hi: [140] })
    expect(mortgage).toEqual({ lo: [-30], hi: [0] })
  })
})

describe('linePath', () => {
  it('builds an SVG path starting with a move command', () => {
    expect(
      linePath([
        { x: 0, y: 0 },
        { x: 10, y: 5 },
      ]),
    ).toBe('M0.0,0.0 L10.0,5.0')
  })
})

describe('sparseLabels', () => {
  it('keeps every step-th label and the last', () => {
    const labels = sparseLabels([2020, 2021, 2022, 2023, 2024], 2)
    expect(labels[0]).toBe('2020')
    expect(labels[1]).toBe('')
    expect(labels[2]).toBe('2022')
    expect(labels[3]).toBe('')
    expect(labels[4]).toBe('2024')
  })
})

describe('spreadLabels', () => {
  const kept = (
    steps: number,
    max: number,
  ) =>
    spreadLabels(
      Array.from({ length: steps + 1 }, (_, i) => `m${i}`),
      max,
    ).flatMap((label, i) => (label === '' ? [] : [i]))

  it('keeps the ends and spaces the rest evenly, so the last is not left beside the one before it', () => {
    expect(kept(12, 5)).toEqual([0, 3, 6, 9, 12])
    expect(kept(12, 3)).toEqual([0, 6, 12])
    // Every fourth label and the last would be 12 and 13, one step apart.
    expect(kept(13, 5)).toEqual([0, 3, 7, 10, 13])
    expect(kept(30, 5)).toEqual([0, 8, 15, 23, 30])
  })

  it('keeps fewer where the places do not divide into even gaps', () => {
    expect(kept(3, 3)).toEqual([0, 3])
    expect(kept(3, 5)).toEqual([0, 1, 2, 3])
    expect(kept(5, 3)).toEqual([0, 5])
  })

  it('never leaves two labels closer than three quarters of an even share, whatever the length', () => {
    for (const max of [3, 5]) {
      for (let steps = 1; steps <= 80; steps++) {
        const at = kept(steps, max)
        const share = steps / (at.length - 1)
        expect(at[0]).toBe(0)
        expect(at.at(-1)).toBe(steps)
        expect(at.length).toBeLessThanOrEqual(max)
        for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(share * 0.75)
      }
    }
  })

  it('leaves an axis of one place or none as it is', () => {
    expect(spreadLabels(['a'], 3)).toEqual(['a'])
    expect(spreadLabels([], 3)).toEqual([])
  })
})

describe('spacedRefLines', () => {
  // 100px for 1000 units: a line per 10 units is a line per pixel.
  const scale = makeScale(0, 1000, 100, 0)

  it('keeps lines that are far enough apart', () => {
    expect(spacedRefLines([100, 500, 900], scale, 8)).toEqual([900, 500, 100])
  })

  it('drops a line that would sit on the one above it, keeping the highest of a crowd', () => {
    // The lines are 10px apart at this scale. From 500 (50px down) the next one 25px away is 200,
    // and 100 is then only 10px below that.
    expect(spacedRefLines([100, 200, 300, 400, 500], scale, 25)).toEqual([500, 200])
  })

  it('counts the gap from the last line it kept, not from the last it saw', () => {
    expect(spacedRefLines([900, 850, 800, 750], scale, 8)).toEqual([900, 800])
  })

  it('ignores repeats and values that are not numbers', () => {
    expect(spacedRefLines([500, 500, Number.NaN, Infinity], scale, 8)).toEqual([500])
  })

  it('draws every line when the gap is nothing', () => {
    expect(spacedRefLines([100, 101, 102], scale, 0)).toEqual([102, 101, 100])
  })
})
