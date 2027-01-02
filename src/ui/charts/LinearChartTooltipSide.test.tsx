import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeBars } from '#src/testing/fakeBars.ts'
import { LinearChart } from './LinearChart'
import chartStyles from './charts.module.css'

const props = {
  height: 200,
  series: [{ id: 's', color: '#6366f1', values: [10, 20, 30] }],
  xLabels: ['0', '1', '2'],
  formatValue: String,
  ariaLabel: 'Test chart',
  tooltip: (i: number) => ({ title: `Year ${i}`, lines: [{ label: 'Net worth', value: `${i}k` }] }),
}

function phone() {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: true,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function chartAt(
  top: number,
  bottom: number,
) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top, bottom, height: 0 } as DOMRect)
}

/** A chart at the top of the screen in its own card, and a panel 120 tall that is 190 wide where only its rows say so. */
function chartInCard() {
  installFakeBars()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(340)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(190)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)
  const reading = (value: number) => ({
    id: `at ${value}`,
    color: '#10b981',
    values: [],
    kind: 'scatter' as const,
    points: [0, 1, 2].map((xIndex) => ({ xIndex, value })),
  })
  const { container } = render(
    <section>
      <LinearChart {...props} series={[...props.series, reading(28), reading(6)]} dockInside />
    </section>,
  )
  const svg = container.querySelector('svg')!
  const rect = (
    top: number,
    bottom: number,
  ) => ({ top, bottom, height: bottom - top }) as DOMRect
  svg.parentElement!.getBoundingClientRect = () => rect(20, 220)
  container.querySelector('section')!.getBoundingClientRect = () => rect(-110, 267)
  return svg
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the tooltip of a chart on a phone', () => {
  it('opens above a chart low on the screen, where there is more room above', () => {
    phone()
    chartAt(window.innerHeight - 260, window.innerHeight - 30)
    const { container } = render(<LinearChart {...props} />)
    // Nothing until a point is tapped.
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.keyDown(container.querySelector('svg')!, { key: 'Home' })
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 0')
  })

  it('opens below a chart high on the screen, and stays there as the point changes', () => {
    phone()
    chartAt(80, 310)
    const { container } = render(<LinearChart {...props} />)
    const svg = container.querySelector('svg')!
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 1')
  })

  it.each([
    { reading: 'first', key: 'Home', atRight: true },
    { reading: 'last', key: 'End', atRight: false },
  ])('stands beside its $reading reading where it would hide it', ({ key, atRight }) => {
    phone()
    fireEvent.keyDown(chartInCard(), { key })
    const card = screen.getByRole('tooltip')
    expect(card).toHaveClass(chartStyles.tooltipNarrow!)
    expect(card.classList.contains(chartStyles.tooltipAtRight!)).toBe(atRight)
  })
})
