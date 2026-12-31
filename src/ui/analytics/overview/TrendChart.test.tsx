import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import chartStyles from '#src/ui/charts/charts.module.css'
import { TrendChart } from './TrendChart'
import { buildTrendModel } from './trendChartModel'
import styles from './overview.module.css'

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

function chart(
  spent: number[],
  openMonth = '2027-01',
) {
  const series = spent.map((s, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    totals: { incomeCents: 320_000, spendCents: s * 100, savedCents: 0, investedCents: 0, rate: null },
  }))
  return (
    <TrendChart
      model={buildTrendModel(series, new Map())}
      selectedMonth={series.at(-1)!.month}
      openMonth={openMonth}
      onSelectMonth={() => {}}
    />
  )
}

const figures = (root: HTMLElement) =>
  [...root.querySelectorAll(`text.${styles.trendExtremeLabel}`)].map((t) => t.textContent)
const amounts = (root: HTMLElement) =>
  [...root.querySelectorAll(`text.${chartStyles.yLabel}`)].map((t) => t.textContent)
const rules = (root: HTMLElement) => [...root.querySelectorAll(`line.${styles.trendExtreme}`)]
const barTops = (root: HTMLElement) =>
  [...root.querySelectorAll(`rect.${styles.trendSpend}`)].map((b) => b.getAttribute('y'))

describe('TrendChart', () => {
  it('draws a rule at the top of the highest and the lowest bar, their figures in place of the amounts there', () => {
    const { container } = render(chart([1480, 1120, 1940, 1505]))

    expect(rules(container).map((r) => r.getAttribute('y1'))).toEqual([barTops(container)[2], barTops(container)[1]])
    expect(rules(container).every((r) => r.getAttribute('y1') === r.getAttribute('y2'))).toBe(true)
    expect(figures(container)).toEqual(['1.940 €', '1.120 €'])
    expect(amounts(container)).toEqual(['0 €', '3.000 €'])
    // The gridlines stay.
    expect(container.querySelectorAll(`line.${chartStyles.gridLine}`)).toHaveLength(4)
    expect(screen.getByText('High and low spend')).toBeInTheDocument()
    expect(
      screen.getByRole('img', { name: /highest at 1\.940 € in Mar and lowest at 1\.120 € in Feb\.$/ }),
    ).toBeVisible()
  })

  it('does not call a month under way the lowest', () => {
    const { container } = render(chart([1480, 1120, 1940, 310], '2026-04'))

    expect(figures(container)).toEqual(['1.940 €', '1.120 €'])
    expect(screen.getByText('High, low (finished)')).toBeInTheDocument()
  })

  it('keeps the zero the bars stand on, whatever the lowest came to', () => {
    const cheap = render(chart([1480, 131, 1940]))
    expect([figures(cheap.container), amounts(cheap.container)[0]]).toEqual([['1.940 €', '131 €'], '0 €'])
    cheap.unmount()

    // Both months hardly off the baseline: two rules, and the one figure there is room for.
    const crowded = render(chart([280, 150, 200]))
    expect(rules(crowded.container)).toHaveLength(2)
    expect([figures(crowded.container), amounts(crowded.container)[0]]).toEqual([['280 €'], '0 €'])
    crowded.unmount()

    // The low's figure would move up beside the average line, and be read as its amount.
    const average = render(chart([290, 146, 461, 280]))
    expect(rules(average.container)).toHaveLength(2)
    expect([figures(average.container), amounts(average.container)[0]]).toEqual([['461 €'], '0 €'])
    average.unmount()

    // Nothing spent: the low is the zero, said once.
    const none = render(chart([1480, 0, 1940]))
    expect([figures(none.container), amounts(none.container)[0]]).toEqual([['1.940 €', '0 €'], '1.000 €'])
  })

  it('has zero once on its axis where nothing was spent or earned in any month', () => {
    const model = buildTrendModel(
      ['2026-01', '2026-02'].map((month) => ({
        month,
        totals: { incomeCents: 0, spendCents: 0, savedCents: 0, investedCents: 25_000, rate: null },
      })),
      new Map(),
    )
    const { container } = render(
      <TrendChart model={model} selectedMonth="2026-02" openMonth="2026-02" onSelectMonth={() => {}} />,
    )
    expect(amounts(container)).toEqual(['0 €'])
  })

  it('is as it was where the highest and the lowest read the same', () => {
    const { container } = render(chart([1500, 1500]))

    expect(rules(container)).toHaveLength(0)
    expect(amounts(container)).toEqual(['0 €', '1.000 €', '2.000 €', '3.000 €'])
    expect(screen.queryByText('High and low spend')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Spending bars and income line by month' })).toBeInTheDocument()
  })

  it('holds a figure of six digits or more to the margin, and leaves a shorter one its own width', () => {
    const { container } = render(chart([16_102, 161_020, 95_000]))
    const widths = [...container.querySelectorAll(`text.${styles.trendExtremeLabel}`)].map((t) => [
      t.textContent,
      t.getAttribute('textLength'),
    ])

    expect(widths).toEqual([
      ['161.020 €', '50'],
      ['16.102 €', null],
    ])
  })

  it('keeps the rules while a month is read', () => {
    const { container } = render(chart([1480, 1120, 1940]))
    fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })

    expect(screen.getByRole('tooltip')).toHaveTextContent('Spent1.940,00 €')
    expect(figures(container)).toEqual(['1.940 €', '1.120 €'])
  })
})
