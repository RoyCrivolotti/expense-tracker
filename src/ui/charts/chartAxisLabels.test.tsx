import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { centreWithin } from './centreWithin'
import { ChartEdgeValueLabels, ChartXLabels } from './chartAxisLabels'

const amounts = (ticks: number[]) => {
  const { container } = render(
    <svg>
      <ChartEdgeValueLabels
        geo={{ ticks, tickStep: 100, scaleY: (v) => 200 - v / 2, textLeft: 16 }}
        formatValue={(v) => `${v} €`}
      />
    </svg>,
  )
  return [...container.querySelectorAll('text')].map((t) => [t.textContent, t.getAttribute('x'), t.getAttribute('y')])
}

const years = (
  edgeToEdge: boolean,
  labels: string[],
) => {
  const { container } = render(
    <svg>
      <ChartXLabels
        labels={labels}
        y={190}
        geo={{ xForIndex: (i) => (i * 320) / (labels.length - 1), edgeToEdge, textLeft: 16, textRight: 304 }}
      />
    </svg>,
  )
  return [...container.querySelectorAll('text')].map((t) => ({
    x: Number(t.getAttribute('x')),
    anchor: t.getAttribute('text-anchor'),
  }))
}

describe('the amounts of a chart drawn edge to edge', () => {
  it('stand on their gridlines, clear of the border, with the floor’s zero left out', () => {
    expect(amounts([0, 100, 200])).toEqual([
      ['100 €', '16', '145'],
      ['200 €', '16', '95'],
    ])
  })

  it('name zero where the plot runs below it', () => {
    expect(amounts([-100, 0, 100]).map(([text]) => text)).toEqual(['-100 €', '0 €', '100 €'])
  })
})

describe('the years under a chart', () => {
  it('are moved in whole at the ends of a plot that reaches the borders, and centred on their year between', () => {
    const [first, middle, last] = years(true, ['Jul 26', '10', 'Jul 56'])
    expect(first).toEqual({ x: centreWithin(0, 'Jul 26', { left: 16, right: 304 }), anchor: 'middle' })
    expect(first!.x).toBeGreaterThan(16)
    expect(middle).toEqual({ x: 160, anchor: 'middle' })
    expect(last!.x).toBeLessThan(304)
  })

  it('keep to the plot’s own edges on a chart with margins', () => {
    expect(years(false, ['0', '10', '20'])).toEqual([
      { x: 0, anchor: 'start' },
      { x: 160, anchor: 'middle' },
      { x: 320, anchor: 'end' },
    ])
  })
})
