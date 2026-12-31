import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import chartStyles from './charts.module.css'
import { LinearChart, type ChartSeries } from './LinearChart'
import { nearestIndex } from './useChartFocus'
import { quietTicks } from './linearChartGeometry'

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

function makeLine(
  id: string,
  values: number[],
): ChartSeries {
  return { id, color: '#6366f1', values }
}

const defaultProps = {
  height: 200,
  xLabels: ['2024', '2025', '2026'],
  formatValue: (v: number) => String(v),
  ariaLabel: 'Test chart',
  tooltip: (_i: number) => ({ title: 'Year', lines: [] }),
}

describe('LinearChart', () => {
  describe('an axis topped at a gridline', () => {
    const ys = (container: HTMLElement) => ({
      plotTop: Number(container.querySelector('clipPath rect')!.getAttribute('y')),
      grid: [...container.querySelectorAll(`line.${chartStyles.gridLine}`)].map((l) => Number(l.getAttribute('y1'))),
      labels: [...container.querySelectorAll(`text.${chartStyles.yLabel}`)].map((t) => Number(t.getAttribute('y'))),
      // Every point of every line drawn: "M x y L x y ...".
      lines: [...container.querySelectorAll('svg > path[fill="none"]')].flatMap((p) =>
        [...(p.getAttribute('d') ?? '').matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => Number(m[2])),
      ),
    })
    // A value just past a gridline (where the axis used to stop above its last line), one far past it, a negative line,
    // and cents; on a short chart and a tall one, with the usual grid and the quiet one.
    it.each([
      ['just past a gridline', [0, 4_000_000, 8_080_000], 210],
      ['far past one', [0, 1_000, 5_010_000], 316],
      ['below zero', [-3_370_000, 0, 2_000_000], 210],
      ['in cents', [0, 5, 9], 200],
      ['a mini chart', [1_000_000, 4_000_000, 8_080_000], 120],
    ] as const)('ends every line at or under the top gridline, at the plot top: %s', (_case, values, height) => {
      for (const grid of [undefined, 'quiet'] as const) {
        const { container, unmount } = render(
          <LinearChart
            {...defaultProps}
            height={height}
            grid={grid}
            topAtGridline
            series={[makeLine('s1', [...values])]}
          />,
        )
        const { plotTop, grid: lines, labels, lines: points } = ys(container)
        const top = Math.min(...lines)
        expect(top, `${grid ?? 'usual'} grid`).toBeCloseTo(plotTop, 0)
        expect(labels.some((y) => Math.abs(y - top) < 0.5)).toBe(true)
        for (const y of points) expect(y).toBeGreaterThanOrEqual(top - 0.5)
        // Labels never on top of each other.
        const sorted = [...labels].sort((x, y) => x - y)
        for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(12)
        unmount()
      }
    })

    it.each([
      ['of nothing', 0, true],
      ['of nothing, without it', 0, false],
      ['of a balance that never moved', 500_000_000, false],
    ])('has one gridline, at the value the line is on, for a chart %s', (_case, value, topAtGridline) => {
      const { container } = render(
        <LinearChart
          {...defaultProps}
          fitDomain
          topAtGridline={topAtGridline}
          series={[makeLine('s1', [value, value, value])]}
        />,
      )
      const drawn = [...container.querySelectorAll(`text.${chartStyles.yLabel}`)]
      expect(drawn.map((label) => label.textContent)).toEqual([String(value)])
      const { labels, lines } = ys(container)
      expect(new Set([...labels, ...lines]).size).toBe(1)
    })

    it('stops a little past the data without it, as every other chart does', () => {
      const { container } = render(
        <LinearChart {...defaultProps} height={210} series={[makeLine('s1', [0, 4_000_000, 8_080_000])]} />,
      )
      const { plotTop, grid } = ys(container)
      expect(Math.min(...grid)).toBeGreaterThan(plotTop + 1)
    })
  })

  describe('a quiet grid', () => {
    it.each([
      [[0], [0]],
      [
        [0, 5],
        [0, 5],
      ],
      [
        [0, 2, 4],
        [0, 2, 4],
      ],
      [
        [0, 2, 4, 6],
        [0, 4],
      ],
      [
        [0, 2, 4, 6, 8],
        [0, 4, 8],
      ],
      [
        [0, 1, 2, 3, 4, 5, 6],
        [0, 3, 6],
      ],
      [
        [-20, -10, 0, 10, 20],
        [-20, 0, 20],
      ],
    ])('thins %j to %j', (ticks, kept) => {
      expect(quietTicks(ticks)).toEqual(kept)
    })

    const labelled = (container: HTMLElement) => [...container.querySelectorAll(`text.${chartStyles.yLabel}`)]
    const gridLines = (container: HTMLElement) => [...container.querySelectorAll(`line.${chartStyles.gridLine}`)]
    // Values from cents to millions, on charts short and tall: the ladder of steps differs for each.
    it.each([
      [200, [0, 5, 9]],
      [316, [0, 50_000, 808_034_370]],
      [480, [12, 7_000, 41_000]],
      [210, [0, 123_456_789, 999_999_999]],
    ])('draws three lines at most, the axis among them, on a %ipx chart', (height, values) => {
      const { container } = render(
        <LinearChart {...defaultProps} height={height} grid="quiet" series={[makeLine('s1', values)]} />,
      )
      expect(labelled(container).length).toBeGreaterThanOrEqual(2)
      expect(labelled(container).length).toBeLessThanOrEqual(3)
    })

    it('keeps every line it draws where the full grid has it', () => {
      const ys = (grid: 'quiet' | undefined) => {
        const { container, unmount } = render(
          <LinearChart {...defaultProps} height={316} grid={grid} series={[makeLine('s1', [0, 40, 808])]} />,
        )
        const found = labelled(container).map((t) => `${t.textContent}@${t.getAttribute('y')}`)
        unmount()
        return found
      }
      const quiet = ys('quiet')
      expect(quiet.length).toBe(3)
      for (const label of quiet) expect(ys(undefined)).toContain(label)
    })

    it('draws its lines solid, where the default grid has dashes', () => {
      const quiet = render(<LinearChart {...defaultProps} grid="quiet" series={[makeLine('s1', [0, 50, 100])]} />)
      expect(gridLines(quiet.container).length).toBeGreaterThan(0)
      for (const line of gridLines(quiet.container)) expect(line).toHaveClass(chartStyles.gridLineSolid!)
      quiet.unmount()
      const plain = render(<LinearChart {...defaultProps} series={[makeLine('s1', [0, 50, 100])]} />)
      expect(gridLines(plain.container).length).toBeGreaterThan(3)
      for (const line of gridLines(plain.container)) expect(line).not.toHaveClass(chartStyles.gridLineSolid!)
    })
  })

  it('names the turning points it is given, at their places on the axis', () => {
    render(
      <LinearChart
        {...defaultProps}
        series={[makeLine('s1', [10, 20, 30])]}
        labeledMarkers={[{ index: 1, label: 'Loan paid off' }]}
      />,
    )
    expect(screen.getByText('Loan paid off')).toBeInTheDocument()
  })

  it('tells the tick labels how far apart the ticks are', () => {
    const seen: [number, number][] = []
    const formatValue = (
      value: number,
      step: number,
    ) => {
      seen.push([value, step])
      return String(value)
    }
    render(<LinearChart {...defaultProps} formatValue={formatValue} fitDomain series={[makeLine('s1', [100, 140])]} />)
    const ticks = seen.map(([value]) => value)
    expect(ticks.length).toBeGreaterThan(1)
    for (const [, step] of seen) expect(step).toBe(ticks[1]! - ticks[0]!)
  })

  it('draws no turning points when it is given none', () => {
    const { container } = render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)
    expect(container.querySelector(`.${chartStyles.markerLabel}`)).toBeNull()
  })

  it('leaves 16px above the plot unless asked for less', () => {
    const plotTop = (props: { padTop?: number }) => {
      const { container, unmount } = render(
        <LinearChart {...defaultProps} {...props} series={[makeLine('s1', [10, 20, 30])]} />,
      )
      const rect = container.querySelector('clipPath rect')
      unmount()
      return rect?.getAttribute('y')
    }

    expect(plotTop({})).toBe('16')
    expect(plotTop({ padTop: 8 })).toBe('8')
  })

  it('draws a step as a straight drop on the anniversary, not a slope across the year', () => {
    const line = { ...makeLine('s1', [10, 20, 25]), preStep: [10, 20, 60] }
    const { container } = render(<LinearChart {...defaultProps} series={[line]} />)

    const d = container.querySelector('path[stroke-width="2"]')?.getAttribute('d') ?? ''
    const xs = [...d.matchAll(/[ML]([\d.]+),/g)].map((m) => m[1])
    // Four points: the three years and the one before the step, which shares the last year's x.
    expect(xs).toHaveLength(4)
    expect(xs[2]).toBe(xs[3])
  })

  it('makes room for the value before a step, which is higher than anything the line ends at', () => {
    const flat = { ...makeLine('s1', [10, 20, 25]) }
    const stepped = { ...flat, preStep: [10, 20, 600] }
    const top = (series: ChartSeries) => {
      const { container, unmount } = render(<LinearChart {...defaultProps} series={[series]} />)
      const years = new Set(defaultProps.xLabels)
      const labels = [...container.querySelectorAll('text')]
        .filter((t) => !years.has(t.textContent ?? ''))
        .map((t) => Number(t.textContent))
        .filter(Number.isFinite)
      unmount()
      return Math.max(...labels)
    }
    expect(top(stepped)).toBeGreaterThan(top(flat))
  })

  it('draws the edges of a band through a step too', () => {
    const band: ChartSeries = {
      id: 'band',
      color: '#6366f1',
      values: [],
      kind: 'band',
      band: { lo: [10, 20, 15], hi: [10, 30, 35], loPre: [10, 20, 40], hiPre: [10, 30, 70] },
    }
    const { container } = render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 25, 25]), band]} />)

    const d = container.querySelector('clipPath + g path')?.getAttribute('d') ?? ''
    // Three years and a point before the step on each edge, and the path is closed.
    expect(d.match(/[ML]/g)).toHaveLength(8)
    expect(d.endsWith('Z')).toBe(true)
  })

  it('draws a reference curve as a dashed path through one point per place, inside the plot', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[makeLine('s1', [10, 20, 30])]}
        refCurves={[{ id: 'target', values: [50, 40, 30] }]}
      />,
    )

    const path = container.querySelector(`path.${chartStyles.refLine}`)
    expect(path?.getAttribute('d')?.match(/[ML]/g)).toHaveLength(3)
    expect(path?.closest('g')?.getAttribute('clip-path')).toMatch(/^url\(#/)
  })

  it('does not stretch the axis to a reference curve, which is clipped where it leaves the plot', () => {
    const top = (refCurves: { id: string; values: number[] }[] | undefined) => {
      const { container, unmount } = render(
        <LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} {...(refCurves ? { refCurves } : {})} />,
      )
      const years = new Set(defaultProps.xLabels)
      const ticks = [...container.querySelectorAll('text')]
        .filter((t) => !years.has(t.textContent ?? ''))
        .map((t) => Number(t.textContent))
        .filter(Number.isFinite)
      unmount()
      return Math.max(...ticks)
    }
    expect(top([{ id: 'far', values: [9_000, 8_000, 7_000] }])).toBe(top(undefined))
  })

  it('describes how to step through a chart that takes focus, which nothing on it says', () => {
    render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)

    const chart = screen.getByRole('img', { name: 'Test chart' })
    expect(chart).toHaveAccessibleDescription(/left and right arrow keys to step through the years/)
  })

  it('has no keyboard description where the chart cannot take focus', () => {
    // Tooltip hidden and nobody tracking the focus: it is not a stop, so there is no way to describe.
    render(<LinearChart {...defaultProps} tooltipMode="hidden" series={[makeLine('s1', [10, 20, 30])]} />)

    expect(screen.getByRole('img', { name: 'Test chart' })).not.toHaveAttribute('aria-describedby')
  })

  it('draws a reference line only where it can be told from the one above it', () => {
    // 1 000 to 9 000 on an axis of a million are a pixel or two apart: one dashed smear.
    const count = (refLines: number[]) => {
      const { container, unmount } = render(
        <LinearChart {...defaultProps} refLines={refLines} series={[makeLine('s1', [0, 500_000, 1_000_000])]} />,
      )
      const lines = container.querySelectorAll(`.${chartStyles.refLine}`).length
      unmount()
      return lines
    }

    expect(count([1_000, 2_000, 3_000, 4_000, 5_000])).toBe(1)
    expect(count([1_000, 2_000, 3_000, 4_000, 5_000, 600_000])).toBe(2)
  })

  describe('lines of different lengths', () => {
    /** The x of each point in a line's path, in order. */
    const xsOf = (path: Element) =>
      [...(path.getAttribute('d') ?? '').matchAll(/[ML]([\d.]+),/g)].map((m) => Number(m[1]))

    function drawn(
      first: number[],
      second: number[],
    ) {
      const { container } = render(
        <LinearChart
          {...defaultProps}
          xLabels={['0', '1', '2', '3', '4']}
          series={[
            { ...makeLine('a', first), color: '#6366f1' },
            { ...makeLine('b', second), color: '#10b981' },
          ]}
        />,
      )
      const [a, b] = [...container.querySelectorAll('path[fill="none"]')]
      return { a: xsOf(a!), b: xsOf(b!) }
    }

    it('ends the shorter line where its values end, on an axis as long as the longer one', () => {
      const { a, b } = drawn([10, 20], [10, 20, 30, 40, 50])

      expect(a).toHaveLength(2)
      expect(b).toHaveLength(5)
      // The same year is in the same place on both, and the short line stops at its last year.
      expect(a[1]).toBe(b[1])
      expect(a[1]).toBeLessThan(b[4]!)
    })

    it('does not shorten the axis when the first line is the short one', () => {
      const short = drawn([10, 20], [10, 20, 30, 40, 50])
      const long = drawn([10, 20, 30, 40, 50], [10, 20])

      expect(short.b).toEqual(long.a)
    })
  })

  it('keeps the plot inside the box however much room above it is asked for', () => {
    const clip = (padTop: number) => {
      const { container, unmount } = render(
        <LinearChart {...defaultProps} height={112} padTop={padTop} series={[makeLine('s1', [10, 20, 30])]} />,
      )
      const rect = container.querySelector('clipPath rect')!
      unmount()
      return { y: Number(rect.getAttribute('y')), height: Number(rect.getAttribute('height')) }
    }

    // The plot always keeps a pixel above the 28px of x-axis labels, so its clip stays drawable.
    expect(clip(90)).toEqual({ y: 83, height: 2 })
    expect(clip(112)).toEqual({ y: 83, height: 2 })
    expect(clip(-6)).toEqual({ y: 0, height: 85 })
    expect(clip(0)).toEqual({ y: 0, height: 85 })
    expect(clip(83)).toEqual({ y: 83, height: 2 })
  })

  describe('with the room above the plot that was asked for', () => {
    // 28px of x-axis labels sit under the plot, so on a 112px chart it ends at 84.
    const HEIGHT = 112
    const PLOT_BOTTOM = 84

    afterEach(() => {
      Reflect.deleteProperty(document.documentElement, 'clientHeight')
      Reflect.deleteProperty(document.documentElement, 'clientWidth')
    })

    function renderChart(padTop?: number) {
      const props = padTop === undefined ? {} : { padTop }
      const utils = render(
        <LinearChart {...defaultProps} {...props} height={HEIGHT} series={[makeLine('s1', [0, 50, 100])]} />,
      )
      return { ...utils, svg: utils.container.querySelector('svg')! }
    }

    const gridYs = (container: HTMLElement) =>
      [...container.querySelectorAll('line')].map((line) => Number(line.getAttribute('y1')))

    it.each([8, 16, 40])('scales the values between the top of the plot, %ipx down, and its bottom', (padTop) => {
      const { container } = renderChart(padTop)

      const ys = gridYs(container)
      expect(Math.min(...ys)).toBe(padTop)
      expect(Math.max(...ys)).toBe(PLOT_BOTTOM)
    })

    it('leaves 16px above the plot for the scale too, unless asked for less', () => {
      const { container } = renderChart()

      expect(Math.min(...gridYs(container))).toBe(16)
    })

    it.each([8, 40])('marks the focused step over the plot, from %ipx down to its bottom', (padTop) => {
      const { container, svg } = renderChart(padTop)

      fireEvent.keyDown(svg, { key: 'End' })

      const crosshair = container.querySelector(`.${chartStyles.crosshair}`)!
      expect(Number(crosshair.getAttribute('y1'))).toBe(padTop)
      expect(Number(crosshair.getAttribute('y2'))).toBe(PLOT_BOTTOM)
      // The last value is the top of the scale, and the first its bottom.
      expect(Number(container.querySelector('circle')!.getAttribute('cy'))).toBe(padTop)
      fireEvent.keyDown(svg, { key: 'Home' })
      expect(Number(container.querySelector('circle')!.getAttribute('cy'))).toBe(PLOT_BOTTOM)
    })

    it.each([
      [8, 300],
      [40, 332],
    ])('points a tooltip at the top of the plot, which is at %ipx, so it opens at %ipx', (padTop, opensAt) => {
      // jsdom lays nothing out: the chart is 112px tall, 300px down the page, and the page is tall enough to show it.
      Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 768 })
      Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1024 })
      const { svg } = renderChart(padTop)
      svg.getBoundingClientRect = () => ({ left: 0, top: 300, width: 360, height: HEIGHT }) as DOMRect
      Object.defineProperty(svg, 'viewBox', { value: { baseVal: { x: 0, y: 0, width: 360, height: HEIGHT } } })

      fireEvent.keyDown(svg, { key: 'Home' })

      // 8px above the anchor, since the tooltip has no height here.
      expect(screen.getByRole('tooltip').style.top).toBe(`${opensAt}px`)
    })
  })

  describe('fillHeight', () => {
    const viewBoxOf = (container: HTMLElement) => container.querySelector('svg')!.getAttribute('viewBox')

    afterEach(() => vi.restoreAllMocks())

    function inABox(
      width: number,
      height: number,
    ) {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width)
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height)
    }

    it('is drawn at the height of its box, and keeps the wrapper free of padding', () => {
      inABox(700, 262)
      const { container } = render(<LinearChart {...defaultProps} fillHeight series={[makeLine('s1', [10, 20, 30])]} />)
      expect(viewBoxOf(container)).toBe('0 0 700 262')
      expect(container.firstElementChild!.className).toContain(chartStyles.chartWrapFill)
    })

    it('is drawn at its height prop until its box has been measured', () => {
      inABox(700, 0)
      const { container } = render(<LinearChart {...defaultProps} fillHeight series={[makeLine('s1', [10, 20, 30])]} />)
      expect(viewBoxOf(container)).toBe('0 0 700 200')
    })

    it('is never drawn shorter than there is room for a plot', () => {
      inABox(700, 60)
      const { container } = render(<LinearChart {...defaultProps} fillHeight series={[makeLine('s1', [10, 20, 30])]} />)
      expect(viewBoxOf(container)).toBe('0 0 700 120')
    })

    it('leaves a chart that does not fill its box at its height prop, and its wrapper padded', () => {
      inABox(700, 262)
      const { container } = render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)
      expect(viewBoxOf(container)).toBe('0 0 700 200')
      expect(container.firstElementChild!.className).not.toContain(chartStyles.chartWrapFill)
    })
  })

  it('is a Tab stop only when something shows where the arrow keys have moved the focus', () => {
    const tabIndexOf = (props: Partial<Parameters<typeof LinearChart>[0]>) => {
      const { container, unmount } = render(
        <LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} {...props} />,
      )
      const svg = container.querySelector('svg')!
      const tabIndex = svg.getAttribute('tabindex')
      unmount()
      return tabIndex
    }

    expect(tabIndexOf({})).toBe('0')
    expect(tabIndexOf({ tooltipMode: 'full' })).toBe('0')
    // A caller reading the focus (the hero chart's live legend) is the readout.
    expect(tabIndexOf({ tooltipMode: 'hidden', onActiveIndexChange: vi.fn() })).toBe('0')
    // Nothing reads the marker: still focusable by click, but not a stop on the way past.
    expect(tabIndexOf({ tooltipMode: 'hidden' })).toBe('-1')
  })

  it('steps the focus with the arrow keys and clears it with Escape', () => {
    const onActiveIndexChange = vi.fn()
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[makeLine('s1', [10, 20, 30])]}
        onActiveIndexChange={onActiveIndexChange}
        tooltipMode="hidden"
      />,
    )
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('tabindex')).toBe('0')

    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(1)
    fireEvent.keyDown(svg, { key: 'End' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(2)
    // Past the end stays put rather than wrapping or going out of range.
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(2)
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(svg, { key: 'ArrowLeft' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(null)
    // ArrowLeft with nothing focused starts from the far end.
    fireEvent.keyDown(svg, { key: 'ArrowLeft' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(2)
    // Keys the chart does not use leave the focus alone.
    fireEvent.keyDown(svg, { key: 'a' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(2)
    fireEvent.blur(svg)
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(null)
  })

  it('starts at, and keeps, the step its focus options give it', () => {
    const onActiveIndexChange = vi.fn()
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[makeLine('s1', [10, 20, 30])]}
        onActiveIndexChange={onActiveIndexChange}
        tooltipMode="hidden"
        focus={{ sticky: true, initial: 1 }}
      />,
    )
    const svg = container.querySelector('svg')!
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(1)

    fireEvent.blur(svg)
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(1)
    fireEvent.keyDown(svg, { key: 'End' })
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(2)
  })

  it('picks the nearest step while a finger drags, and only within reach for a hover', () => {
    const x = (i: number) => i * 100
    // Hover: a point between two steps but further than the reach from both is nothing.
    expect(nearestIndex(150, 3, x, 28)).toBeNull()
    expect(nearestIndex(120, 3, x, 28)).toBe(1)
    // Drag: the finger is still on the chart, so the nearest step stays lit.
    expect(nearestIndex(150, 3, x)).toBe(1)
    expect(nearestIndex(-500, 3, x)).toBe(0)
    expect(nearestIndex(500, 3, x)).toBe(2)
    expect(nearestIndex(0, 0, x)).toBeNull()
  })

  it('draws in a viewBox as wide as its container, in CSS pixels', () => {
    const { container } = render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)
    // jsdom lays nothing out, so the fallback width applies until something measures.
    expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 360 200')
  })

  it('renders with a single line series', () => {
    const { container } = render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelectorAll('path').length).toBeGreaterThan(0)
  })

  it('renders scatter series circles', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[
          makeLine('line', [10, 20, 30]),
          {
            id: 'actuals',
            color: '#22c55e',
            values: [],
            kind: 'scatter',
            points: [
              { xIndex: 0.5, value: 15 },
              { xIndex: 1.5, value: 25 },
            ],
          },
        ]}
      />,
    )
    // scatter renders circles; line renders focus circles only on interaction
    const circles = container.querySelectorAll('circle')
    expect(circles.length).toBeGreaterThanOrEqual(2)
  })

  it('renders band series path', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[
          makeLine('line', [10, 20, 30]),
          {
            id: 'band',
            color: '#6366f1',
            values: [],
            kind: 'band',
            band: { lo: [5, 15, 25], hi: [15, 25, 35] },
          },
        ]}
      />,
    )
    // band layer renders a filled path in addition to line series paths
    const paths = container.querySelectorAll('path')
    expect(paths.length).toBeGreaterThanOrEqual(2)
  })

  it('renders today marker when todayIndex is provided', () => {
    const { container } = render(
      <LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} todayIndex={1} />,
    )
    const lines = container.querySelectorAll('line')
    // grid lines + today marker line
    expect(lines.length).toBeGreaterThan(0)
  })

  it('includes scatter values in the y-domain', () => {
    // If scatter is at value 500 (well above line max 30), domain must expand
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[
          makeLine('line', [10, 20, 30]),
          {
            id: 'actuals',
            color: '#22c55e',
            values: [],
            kind: 'scatter',
            points: [{ xIndex: 1, value: 500 }],
          },
        ]}
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('calls onActiveIndexChange when provided', () => {
    const cb = vi.fn()
    render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} onActiveIndexChange={cb} />)
    // Initially no active index — cb called with null
    expect(cb).toHaveBeenCalledWith(null)
  })

  it('raises the y-axis scale when yDomainMax exceeds the natural domain', () => {
    const { container } = render(
      <LinearChart {...defaultProps} series={[makeLine('line', [10, 20, 30])]} yDomainMax={1000} />,
    )
    const gridLabels = [...container.querySelectorAll('text[text-anchor="end"]')].map((t) => Number(t.textContent))
    expect(Math.max(...gridLabels)).toBeGreaterThanOrEqual(1000)
  })

  it('does not shrink the y-axis below data that already exceeds yDomainMax', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        series={[
          makeLine('line', [10, 20, 30]),
          {
            id: 'actuals',
            color: '#22c55e',
            values: [],
            kind: 'scatter',
            points: [{ xIndex: 1, value: 500 }],
          },
        ]}
        yDomainMax={50}
      />,
    )
    const gridLabels = [...container.querySelectorAll('text[text-anchor="end"]')].map((t) => Number(t.textContent))
    expect(Math.max(...gridLabels)).toBeGreaterThanOrEqual(500)
  })

  it('fits the axis to the lines, not to a band that runs far above them', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        xLabels={['a', 'b', 'c']}
        series={[
          {
            id: 'band',
            color: '#6366f1',
            values: [],
            kind: 'band',
            band: { lo: [10, 15, 20], hi: [50, 90, 300] },
          },
          makeLine('line', [10, 20, 30]),
        ]}
      />,
    )
    const gridLabels = [...container.querySelectorAll('text[text-anchor="end"]')]
      .map((t) => Number(t.textContent))
      .filter(Number.isFinite)
    expect(Math.max(...gridLabels)).toBeLessThan(100)
  })

  it('clips the band at the plot, since it can now run past the top of the axis', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        xLabels={['a', 'b', 'c']}
        series={[
          { id: 'band', color: '#6366f1', values: [], kind: 'band', band: { lo: [1, 2, 3], hi: [50, 90, 300] } },
          makeLine('line', [10, 20, 30]),
        ]}
      />,
    )
    const clip = container.querySelector('clipPath')
    expect(clip).not.toBeNull()
    const group = container.querySelector(`g[clip-path="url(#${clip!.id})"]`)
    expect(group?.querySelector('path')).not.toBeNull()
  })

  it('still draws a band that has no line beside it in full', () => {
    const { container } = render(
      <LinearChart
        {...defaultProps}
        xLabels={['a', 'b', 'c']}
        series={[
          { id: 'band', color: '#6366f1', values: [], kind: 'band', band: { lo: [10, 15, 20], hi: [50, 90, 300] } },
        ]}
      />,
    )
    const gridLabels = [...container.querySelectorAll('text[text-anchor="end"]')]
      .map((t) => Number(t.textContent))
      .filter(Number.isFinite)
    expect(Math.max(...gridLabels)).toBeGreaterThanOrEqual(300)
  })

  it('renders without todayIndex without error', () => {
    expect(() => render(<LinearChart {...defaultProps} series={[makeLine('s1', [10, 20, 30])]} />)).not.toThrow()
  })

  it("closes the other chart's tooltip when a second one opens, so only one shows at a time", () => {
    const { container } = render(
      <>
        <LinearChart
          {...defaultProps}
          series={[makeLine('a', [10, 20, 30])]}
          tooltip={() => ({ title: 'Chart A', lines: [] })}
        />
        <LinearChart
          {...defaultProps}
          series={[makeLine('b', [40, 50, 60])]}
          tooltip={() => ({ title: 'Chart B', lines: [] })}
        />
      </>,
    )
    const [svgA, svgB] = container.querySelectorAll('svg')

    fireEvent.keyDown(svgA!, { key: 'ArrowRight' })
    let tooltips = document.body.querySelectorAll('[role="tooltip"]')
    expect(tooltips).toHaveLength(1)
    expect(tooltips[0]).toHaveTextContent('Chart A')

    fireEvent.keyDown(svgB!, { key: 'ArrowRight' })
    tooltips = document.body.querySelectorAll('[role="tooltip"]')
    expect(tooltips).toHaveLength(1)
    expect(tooltips[0]).toHaveTextContent('Chart B')
  })

  it('never claims the shared tooltip slot when tooltipMode is hidden', () => {
    const { container } = render(
      <>
        <LinearChart
          {...defaultProps}
          series={[makeLine('hero', [10, 20, 30])]}
          tooltip={() => ({ title: 'Hero', lines: [] })}
          tooltipMode="hidden"
        />
        <LinearChart
          {...defaultProps}
          series={[makeLine('normal', [40, 50, 60])]}
          tooltip={() => ({ title: 'Normal', lines: [] })}
        />
      </>,
    )
    const [svgHero, svgNormal] = container.querySelectorAll('svg')

    fireEvent.keyDown(svgNormal!, { key: 'ArrowRight' })
    expect(document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1)

    // Focusing the hidden-mode chart never renders its own tooltip, and must not close
    // the real one open elsewhere on the page.
    fireEvent.keyDown(svgHero!, { key: 'ArrowRight' })
    const tooltips = document.body.querySelectorAll('[role="tooltip"]')
    expect(tooltips).toHaveLength(1)
    expect(tooltips[0]).toHaveTextContent('Normal')
  })
})

describe('a line and band that start part-way along the axis', () => {
  // 0..4 across 360px less the margins (56 left, 16 right): 72px a place.
  const at = (place: number) => 56 + place * 72
  const later: ChartSeries = {
    id: 'later',
    color: '#f59e0b',
    values: [20, 30, 25],
    preStep: [20, 35, 28],
    xs: [1.5, 2.5, 3.5],
  }
  const band: ChartSeries = {
    id: 'band',
    color: '#f59e0b',
    values: [],
    kind: 'band',
    xs: [1.5, 2.5, 3.5],
    band: { lo: [20, 26, 22], hi: [20, 34, 30] },
  }
  const props = {
    ...defaultProps,
    xLabels: ['0', '1', '2', '3', '4'],
    series: [makeLine('first', [10, 12, 14, 16, 18]), later, band],
  }

  it('draws the line from its own first x, with nothing before it, and the band beside it', () => {
    const { container } = render(<LinearChart {...props} />)
    const path = [...container.querySelectorAll('path')].find(
      (p) => p.getAttribute('style')?.includes('245, 158, 11') && p.getAttribute('fill') === 'none',
    )!
    const xs = (path.getAttribute('d') ?? '').match(/[ML]\s?([\d.]+)/g)!.map((m) => Number(m.replace(/[ML]\s?/, '')))
    expect(xs[0]).toBeCloseTo(at(1.5), 1)
    expect(Math.min(...xs)).toBeCloseTo(at(1.5), 1)
    expect(Math.max(...xs)).toBeCloseTo(at(3.5), 1)
    const area = container.querySelector('path[aria-hidden]')!.getAttribute('d') ?? ''
    expect(Number(area.match(/M\s?([\d.]+)/)![1])).toBeCloseTo(at(1.5), 1)
  })

  it('marks the year pointed at on the line only where the line is, and tags it there', () => {
    const { container } = render(
      <LinearChart {...props} valueTags={{ format: (v) => `v${Math.round(v)}`, textOn: () => '#000' }} />,
    )
    const svg = container.querySelector('svg')!
    const dots = () => container.querySelectorAll('circle').length
    fireEvent.keyDown(svg, { key: 'Home' })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    // Place 1: only the first line has started.
    expect(dots()).toBe(1)
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    // Place 2: both, the later one halfway from 20 to the 35 it reached before its step.
    expect(dots()).toBe(2)
    expect(screen.getByText('v28')).toBeInTheDocument()
  })
})

describe('a floating card that takes presses', () => {
  const draw = (solidCard: boolean) => {
    vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 300, 400, 200))
    Object.defineProperty(SVGSVGElement.prototype, 'viewBox', {
      configurable: true,
      get: () => ({ baseVal: { x: 0, y: 0, width: 400, height: 200 } }),
    })
    render(<LinearChart {...defaultProps} series={[makeLine('a', [1, 2, 3])]} solidCard={solidCard} />)
    fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })
    return screen.getByRole('tooltip')
  }
  const tap = (el: Element) => {
    fireEvent.pointerDown(el, { pointerId: 1, clientX: 5, clientY: 5 })
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 5, clientY: 5 })
  }
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(SVGSVGElement.prototype, 'viewBox')
  })

  it('stays open when it is tapped, though it is not inside its chart, and closes on a tap elsewhere', () => {
    const card = draw(true)
    expect(card.parentElement).toBe(document.body)
    tap(card)
    expect(screen.getByRole('tooltip')).toBe(card)
    tap(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('stands clear of the room over the plot, where a mouse still reads the chart', () => {
    expect(draw(true).style.top).toBe('292px')
  })

  it('is placed from the plot otherwise', () => {
    expect(draw(false).style.top).toBe('308px')
  })
})
