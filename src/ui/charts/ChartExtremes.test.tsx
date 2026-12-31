import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import chartStyles from './charts.module.css'
import { ChartExtremes, type ChartExtremeMarks } from './ChartExtremes'
import { LinearChart, type ChartSeries } from './LinearChart'

beforeAll(() => {
  // The docked tooltip reads a media query; jsdom has no matchMedia.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

/** A plot from 56 to 300 across and 22 to 158 down, where place `i` is 61px on and a value its own y. */
const geo = {
  xForIndex: (i: number) => 56 + i * 61,
  scaleY: (v: number) => v,
  textLeft: 56,
  textRight: 300,
  padTop: 22,
  innerH: 136,
}

const marks: ChartExtremeMarks = {
  color: '#6366f1',
  high: { xIndex: 2, value: 60 },
  low: { xIndex: 1, value: 110 },
  format: (v) => `${v}k €`,
}

function draw(
  extremes: ChartExtremeMarks | undefined,
  active: number | null = null,
  readings: { xIndex: number; value: number }[][] = [],
) {
  return render(
    <svg>
      <ChartExtremes extremes={extremes} readings={readings} geo={geo} active={active} />
    </svg>,
  ).container
}

const rings = (container: HTMLElement) => [...container.querySelectorAll(`circle.${chartStyles.extremeRing}`)]
/** What is painted last at a place: the top one of the dots centred there. */
const topDotAt = (
  container: HTMLElement,
  ring: Element | undefined,
) =>
  [...container.querySelectorAll<SVGCircleElement>(`circle:not(.${chartStyles.extremeRing})`)]
    .filter((dot) => ['cx', 'cy'].every((side) => dot.getAttribute(side) === ring?.getAttribute(side)))
    .at(-1)?.style.fill
const labels = (container: HTMLElement) => [...container.querySelectorAll(`text.${chartStyles.extremeLabel}`)]

describe('ChartExtremes', () => {
  it('rings the two readings in the colour of their line', () => {
    const [high, low] = rings(draw(marks))

    expect([high?.getAttribute('cx'), high?.getAttribute('cy')]).toEqual(['178', '60'])
    expect([low?.getAttribute('cx'), low?.getAttribute('cy')]).toEqual(['117', '110'])
    expect((high as SVGCircleElement).style.stroke).toBe('rgb(99, 102, 241)')
    expect((low as SVGCircleElement).style.stroke).toBe('rgb(99, 102, 241)')
  })

  it.each([
    ['the same reading', 110],
    ['a reading a few pixels off, whose dot runs into it', 107],
  ])("rings its own line's dot where another line, drawn over it, has %s", (_case, other) => {
    const line = (
      id: string,
      color: string,
      values: number[],
    ): ChartSeries => ({
      id,
      color,
      values: [],
      kind: 'scatter',
      connect: true,
      points: values.map((value, xIndex) => ({ xIndex, value })),
    })
    const { container } = render(
      <LinearChart
        height={200}
        xLabels={['a', 'b', 'c']}
        formatValue={String}
        ariaLabel="Two lines"
        tooltip={() => ({ title: '', lines: [] })}
        series={[
          { id: 'axis', color: 'transparent', values: [150, 110, 160] },
          line('marked', '#6366f1', [150, 110, 160]),
          line('over', '#10b981', [130, other, 120]),
        ]}
        extremes={{ ...marks, high: { xIndex: 2, value: 160 }, low: { xIndex: 1, value: 110 } }}
      />,
    )
    const own = 'rgb(99, 102, 241)'
    const [high, low] = rings(container)
    expect([topDotAt(container, high), topDotAt(container, low)]).toEqual([own, own])
    // Over every other dot on the chart, not only those centred on it.
    const circles = [...container.querySelectorAll<SVGCircleElement>('circle')]
    const last = Math.max(...circles.map((c, i) => (c.style.fill === 'rgb(16, 185, 129)' ? i : -1)))
    expect(circles.slice(last + 1).filter((c) => c.style.fill === own)).toHaveLength(2)
  })

  it("names each with its figure, the high's over its ring and the low's under it", () => {
    const [high, low] = labels(draw(marks))

    expect(high).toHaveTextContent('High 60k €')
    expect(low).toHaveTextContent('Low 110k €')
    expect([high?.getAttribute('x'), high?.getAttribute('y')]).toEqual(['178', '48'])
    expect([low?.getAttribute('x'), low?.getAttribute('y')]).toEqual(['117', '129'])
  })

  it("moves a figure off the dot of another line's reading on the same day", () => {
    // Under the low, 18px down: where its label would be.
    const [, low] = labels(draw(marks, null, [[{ xIndex: 1, value: 128 }]]))

    expect([low?.getAttribute('x'), low?.getAttribute('y'), low?.getAttribute('text-anchor')]).toEqual([
      '128',
      '114',
      'start',
    ])
  })

  it('takes the figures away while a place is read, and keeps the rings', () => {
    const container = draw(marks, 0)

    expect(labels(container)).toHaveLength(0)
    expect(rings(container)).toHaveLength(2)
  })

  it('draws nothing without marks', () => {
    expect(draw(undefined).querySelector('[data-chart-extremes]')).toBeNull()
  })
})

describe('a LinearChart with its highest and lowest reading marked', () => {
  const series: ChartSeries[] = [
    { id: 'calendar', color: 'transparent', values: [405, 405, 464, 464] },
    {
      id: 'net-worth',
      color: '#6366f1',
      values: [],
      kind: 'scatter',
      points: [
        { xIndex: 0, value: 430 },
        { xIndex: 1.2, value: 405 },
        { xIndex: 2.6, value: 464 },
      ],
      connect: true,
    },
  ]
  const chart = (extremes: ChartExtremeMarks | undefined) => (
    <LinearChart
      height={200}
      series={series}
      xLabels={['Jan', 'Feb', 'Mar', 'Apr']}
      formatValue={String}
      ariaLabel="Readings"
      tooltip={() => ({ title: 'A day', lines: [{ label: 'Net worth', value: '1', color: '#6366f1' }] })}
      stops={[0, 1.2, 2.6]}
      fitDomain
      extremes={extremes}
    />
  )
  const found: ChartExtremeMarks = {
    color: '#6366f1',
    high: { xIndex: 2.6, value: 464 },
    low: { xIndex: 1.2, value: 405 },
    format: (v) => `${v}k €`,
  }

  it('rings them on their own dots', () => {
    const { container } = render(chart(found))
    const dots = [...container.querySelectorAll(`circle.${chartStyles.scatterDot}`)]
    const [high, low] = rings(container)

    expect(dots).toHaveLength(3)
    expect([high?.getAttribute('cx'), high?.getAttribute('cy')]).toEqual([
      dots[2]?.getAttribute('cx'),
      dots[2]?.getAttribute('cy'),
    ])
    expect([low?.getAttribute('cx'), low?.getAttribute('cy')]).toEqual([
      dots[1]?.getAttribute('cx'),
      dots[1]?.getAttribute('cy'),
    ])
  })

  it('hides the figures while a reading is focused and brings them back after', () => {
    const { container } = render(chart(found))
    expect(labels(container).map((l) => l.textContent)).toEqual(['High 464k €', 'Low 405k €'])

    fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })
    expect(labels(container)).toHaveLength(0)
    expect(rings(container)).toHaveLength(2)

    fireEvent.keyDown(screen.getByRole('img'), { key: 'Escape' })
    expect(labels(container)).toHaveLength(2)
  })

  it('draws no ring and no figure when it is given none', () => {
    const { container } = render(chart(undefined))

    expect(rings(container)).toHaveLength(0)
    expect(labels(container)).toHaveLength(0)
  })
})
