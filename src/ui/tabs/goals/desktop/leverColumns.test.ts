import { describe, expect, it } from 'vitest'
import { leverNeed, rowColumns, type LeverNeed } from './leverColumns'

/** The five levers the bar starts with, as wide as a Mac draws them at the usual text size. */
const NEEDS = [leverNeed(111, 20, 60), leverNeed(73, 20, 50), leverNeed(50, 20, 55), leverNeed(99, 20, 58)]

const total = (
  needs: readonly LeverNeed[],
  size: 'whole' | 'least',
  gap: number,
) => needs.reduce((sum, need) => sum + need[size], gap * (needs.length - 1))

describe('what a lever needs across', () => {
  it('is its name beside its star, or its figure where that is wider', () => {
    expect(leverNeed(100, 20, 60)).toEqual({ whole: 120, least: 105 })
    expect(leverNeed(100, 20, 170)).toEqual({ whole: 170, least: 170 })
  })

  it('never lets the figure give way, only the name', () => {
    // The figure is wider than what is left of the name, and narrower than all of it.
    expect(leverNeed(100, 20, 112)).toEqual({ whole: 120, least: 112 })
  })
})

describe('the columns of one row of levers', () => {
  const whole = total(NEEDS, 'whole', 18)
  const least = total(NEEDS, 'least', 18)

  it('shares the row equally, each at least as wide as its name and figure', () => {
    expect(rowColumns(NEEDS, whole, 18)).toBe(
      'minmax(131px, 1fr) minmax(93px, 1fr) minmax(70px, 1fr) minmax(119px, 1fr)',
    )
  })

  it('shortens names, and no figure, where the row is a pixel short of all of them', () => {
    expect(rowColumns(NEEDS, whole - 1, 18)).toBe(
      'minmax(115px, 131fr) minmax(83px, 93fr) minmax(63px, 70fr) minmax(105px, 119fr)',
    )
    expect(rowColumns(NEEDS, least, 18)).not.toBeNull()
  })

  it('has no row to give where a name would lose more than its share, or a figure anything', () => {
    expect(rowColumns(NEEDS, least - 1, 18)).toBeNull()
    const figures = [leverNeed(50, 20, 170), leverNeed(50, 20, 170)]
    expect(rowColumns(figures, 358, 18)).not.toBeNull()
    expect(rowColumns(figures, 357, 18)).toBeNull()
  })

  it('changes from no row to a row once as the room grows', () => {
    const answers = Array.from({ length: 400 }, (_, i) => rowColumns(NEEDS, 200 + i, 18) !== null)
    expect(answers.filter((row, i) => i > 0 && row !== answers[i - 1])).toEqual([true])
  })
})
