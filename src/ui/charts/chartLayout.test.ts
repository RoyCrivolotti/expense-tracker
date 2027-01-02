import { describe, expect, it } from 'vitest'
import { formatCentsCompact } from '#src/engine/index.ts'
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

  it.each([
    ['a payment of 1,50 €', [150], ['0 €', '1 €']],
    ['a cent', [1], ['0 €']],
    ['under a euro', [0, 80], ['0 €']],
    ['a few euros', [420, 90], ['0 €', '1 €', '2 €', '3 €', '4 €']],
    ['months that barely differ', [150, 151, 149], ['0 €', '1 €']],
    ['an ordinary month', [210_000, 90_000], ['0 €', '500 €', '1.000 €', '1.500 €', '2.000 €']],
  ])('writes each amount once, at its own line: %s', (_, values, labels) => {
    const { max, ticks } = chartAxis(values)
    expect(ticks.map((t) => formatCentsCompact(t))).toEqual(labels)
    expect(ticks.every((t) => t % 100 === 0)).toBe(true)
    expect(max).toBeGreaterThanOrEqual(Math.max(...values))
  })
})
