import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import chartStyles from './charts.module.css'
import { LinearChart, type LinearChartProps } from './LinearChart'

beforeAll(() => {
  // The docked tooltip reads a media query; jsdom has no matchMedia.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  })
})

const props: LinearChartProps = {
  height: 200,
  xLabels: ['2030', '2031', '2032'],
  formatValue: (v: number) => String(v),
  ariaLabel: 'Test chart',
  series: [{ id: 's1', color: '#6366f1', values: [10, 20, 30] }],
  tooltip: (i: number) => ({ title: `${2030 + i}`, lines: [{ label: 'Plan', value: `${10 * (i + 1)}` }] }),
  onActiveIndexChange: () => {},
}

function label(container: HTMLElement): HTMLElement | null {
  return container.querySelector(`.${chartStyles.yearOnLine}`)
}

describe('the year written on the line pointed at', () => {
  it('names the year on its line where no tooltip shows it, and goes when the focus does', () => {
    const { container } = render(<LinearChart {...props} tooltipMode="hidden" yearOnLine />)
    const svg = container.querySelector('svg')!
    expect(label(container)).toBeNull()

    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(label(container)).toHaveTextContent('2030')
    fireEvent.keyDown(svg, { key: 'End' })
    expect(label(container)).toHaveTextContent('2032')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // The list it marks is what a screen reader hears; the label would only say the year twice.
    expect(label(container)).toHaveAttribute('aria-hidden', 'true')

    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(label(container)).toBeNull()
  })

  it('stands on the top of its line and slides along it to stay whole at either end of the axis', () => {
    const { container } = render(<LinearChart {...props} tooltipMode="hidden" yearOnLine />)
    const svg = container.querySelector('svg')!
    // jsdom lays nothing out: the chart is drawn at its fallback width, 360px, with the plot from 56px to 344px.
    fireEvent.keyDown(svg, { key: 'Home' })
    const first = label(container)!
    expect(first.style.left).toBe('56px')
    expect(first.style.top).toBe('calc(var(--chart-wrap-top) + 16px)')
    // No further left than 4px short of the plot, where the top tick's figure is; no further right than the chart.
    expect(first.style.transform).toBe('translate(clamp(-4px, -50%, calc(304px - 100%)), -100%)')

    fireEvent.keyDown(svg, { key: 'End' })
    const last = label(container)!
    expect(last.style.left).toBe('344px')
    expect(last.style.transform).toBe('translate(clamp(-292px, -50%, calc(16px - 100%)), -100%)')
  })

  it('is not drawn where a tooltip already names the year, or where the chart does not ask for it', () => {
    const shown = render(<LinearChart {...props} yearOnLine />)
    fireEvent.keyDown(shown.container.querySelector('svg')!, { key: 'Home' })
    expect(screen.getByRole('tooltip')).toHaveTextContent('2030')
    expect(label(shown.container)).toBeNull()
    shown.unmount()

    const unasked = render(<LinearChart {...props} tooltipMode="hidden" />)
    fireEvent.keyDown(unasked.container.querySelector('svg')!, { key: 'Home' })
    expect(label(unasked.container)).toBeNull()
  })
})
