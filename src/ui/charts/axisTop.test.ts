import { describe, expect, it } from 'vitest'
import { topAtGridlineScale } from './axisTop'

const M = 100_000_000 // a million euros, in cents

describe('an axis topped at a gridline', () => {
  it.each([
    [5_010_000_00, 6 * M, [0, 3 * M, 6 * M]],
    [8_080_000_00, 10 * M, [0, 5 * M, 10 * M]],
    [1_210_000_00, 1.5 * M, [0, 0.75 * M, 1.5 * M]],
    [2_000_000_00, 2 * M, [0, 1 * M, 2 * M]],
    [2_400_000_00, 2.5 * M, [0, 1.25 * M, 2.5 * M]],
  ])('tops %i at the next round figure, %i, with the quiet grid evenly under it', (max, top, ticks) => {
    const scale = topAtGridlineScale(0, max, 3)
    expect(scale.max).toBe(top)
    expect(scale.ticks).toEqual(ticks)
  })

  it('leaves the highest line at three quarters of the plot or more, for any value', () => {
    let worst = 1
    for (let max = 1_000; max < 100 * M; max = Math.round(max * 1.013)) {
      const { max: top } = topAtGridlineScale(0, max, 3)
      expect(top).toBeGreaterThanOrEqual(max)
      worst = Math.min(worst, max / top)
    }
    expect(worst).toBeGreaterThan(0.74)
  })

  it('spaces more lines the usual steps apart where the height has room', () => {
    expect(topAtGridlineScale(0, 5_500_000_00, 5).ticks).toEqual([0, 2 * M, 4 * M, 6 * M])
  })

  it('runs under zero only as far as the lowest point, with zero and the top labelled', () => {
    // 20k € under an 8M € top: the plot stops at −20k €, too close to zero's label for one of its own.
    expect(topAtGridlineScale(-2_000_000, 8_080_000_00, 4, 0.08)).toMatchObject({
      min: -2_000_000,
      max: 10 * M,
      ticks: [0, 5 * M, 10 * M],
    })
    // 1,8M € under a 10M € top: far enough for its label, a finer figure than the gridlines' step.
    expect(topAtGridlineScale(-1_790_000_00, 10 * M, 4, 0.08).ticks).toEqual([-1.8 * M, 0, 5 * M, 10 * M])
    // Mostly under zero: the gridlines step from the deeper side, and the top clears zero's label.
    expect(topAtGridlineScale(-5 * M, 100_000_00, 4, 0.08).ticks).toEqual([-5 * M, -2.5 * M, 0, 0.5 * M])
    expect(topAtGridlineScale(-5 * M, 0, 4, 0.08).ticks).toEqual([-5 * M, -2.5 * M, 0])
  })

  // The sweep: tops from 1 € to 1.000M €, just under, on and over each rung; dips from 1 cent to three times the top,
  // and plans with nothing or almost nothing above zero; the quiet grid's lines and more; a mini chart's height and a
  // full-screen one.
  const tops = [100, 1_000, 100_000_00, 8_080_000_00, 100_000_000_000].flatMap((t) =>
    [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8].flatMap((r) => [r * t - 1, r * t, r * t + 1]),
  )
  const dips = (top: number) => [0, 1, top * 0.001, top * 0.02, top * 0.2, top * 0.7, top, top * 3].map(Math.round)
  const cases = tops.flatMap((top) =>
    [...dips(top).map((dip) => [-dip, top]), [-top, 0], [-top, 1], [-top, Math.round(top * 0.01)]].flatMap(([lo, hi]) =>
      [3, 4, 7].flatMap((lines) => [16 / 80, 16 / 200, 16 / 500].map((gap) => ({ lo: lo!, hi: hi!, lines, gap }))),
    ),
  )

  it(`holds every line, labels zero and the top, and leaves under a third empty, in ${cases.length} cases`, () => {
    let worst = 0
    for (const { lo, hi, lines, gap } of cases) {
      const where = `${lo} to ${hi}, ${lines} lines, gap ${gap}`
      const scale = topAtGridlineScale(lo, hi, lines, gap)
      const span = scale.max - scale.min
      expect(scale.min, where).toBeLessThanOrEqual(Math.min(lo, 0))
      expect(scale.max, where).toBeGreaterThanOrEqual(hi)
      expect(scale.ticks, where).toContain(0)
      expect(scale.ticks.at(-1), where).toBe(scale.max)
      for (const t of scale.ticks) expect(Number.isInteger(t), where).toBe(true)
      for (let i = 1; i < scale.ticks.length; i += 1)
        expect(scale.ticks[i]! - scale.ticks[i - 1]!, where).toBeGreaterThanOrEqual(gap * span - 1e-6)
      if (hi > 0 || lo < 0) {
        const empty = (scale.max - Math.max(hi, 0) + (Math.min(lo, 0) - scale.min)) / span
        worst = Math.max(worst, empty)
      }
    }
    expect(worst).toBeLessThan(1 / 3)
  })

  it('says how precisely its labels are written: to the hundredth of a million for 1,25M €', () => {
    expect(topAtGridlineScale(0, 2_400_000_00, 3).step).toBe(1_000_000)
    expect(topAtGridlineScale(0, 5_010_000_00, 3).step).toBe(M)
  })

  it('keeps whole cents, so a chart of nothing has two lines, not one drawn twice', () => {
    const { ticks } = topAtGridlineScale(0, 0, 3)
    expect(new Set(ticks).size).toBe(ticks.length)
  })
})
