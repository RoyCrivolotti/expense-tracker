import { describe, expect, it } from 'vitest'
import { chartAxis } from './chartLayout'

describe('chartAxis', () => {
  it('tops the axis just above the data rather than at the next power-of-ten step', () => {
    // A 2.1k peak used to get a 5k axis, so the bars filled less than half the chart.
    const { max, ticks } = chartAxis([2_100, 900])
    expect(max).toBeGreaterThanOrEqual(2_100)
    expect(max).toBeLessThan(2_100 * 1.09)
    expect(ticks[0]).toBe(0)
    expect(ticks.every((t) => t <= max)).toBe(true)
  })

  it('has a height and only its zero line when there is nothing to draw', () => {
    // A gridline over it could only be a cent up, which the axis writes as a second "0 €".
    expect(chartAxis([0, 0])).toEqual({ max: 1, ticks: [0] })
    expect(chartAxis([])).toEqual({ max: 1, ticks: [0] })
  })
})
