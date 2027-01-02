import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveMoneyFormat } from '#src/engine/index.ts'
import { MoneyFormatContext } from '#src/ui/hooks/moneyFormatContext.ts'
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
  selectedMonth = `2026-${String(spent.length).padStart(2, '0')}`,
) {
  const series = spent.map((s, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    totals: { incomeCents: 320_000, spendCents: s * 100, savedCents: 0, investedCents: 0, rate: null },
  }))
  return (
    <TrendChart
      model={buildTrendModel(series, new Map())}
      selectedMonth={selectedMonth}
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

  it('keeps the rules while a month is read', () => {
    const { container } = render(chart([1480, 1120, 1940]))
    fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })

    expect(screen.getByRole('tooltip')).toHaveTextContent('Spent1.940,00 €')
    expect(figures(container)).toEqual(['1.940 €', '1.120 €'])
  })
})

describe('the room for the amounts beside the Trend chart', () => {
  /** Lays out the amounts, which jsdom does not: each is as wide as its letters, `px` apiece. */
  function layOutText(px: { current: number }) {
    const lengthOf = function (this: SVGElement) {
      return (this.textContent ?? '').length * px.current
    }
    Object.defineProperty(SVGElement.prototype, 'getComputedTextLength', { value: lengthOf, configurable: true })
  }

  afterEach(() => {
    Reflect.deleteProperty(SVGElement.prototype, 'getComputedTextLength')
    Reflect.deleteProperty(document, 'fonts')
  })

  const inCurrency = (
    currency: string,
    spent: number[],
    selectedMonth?: string,
  ) => (
    <MoneyFormatContext value={resolveMoneyFormat(currency, 'de-DE')}>
      {chart(spent, undefined, selectedMonth)}
    </MoneyFormatContext>
  )
  const attributes = (
    root: HTMLElement,
    selector: string,
    name: string,
  ) => new Set([...root.querySelectorAll(selector)].map((e) => Number(e.getAttribute(name))))
  const plotStart = (root: HTMLElement) => attributes(root, 'svg > line, svg > g > line', 'x1')
  const amountsEnd = (root: HTMLElement) => attributes(root, 'text[text-anchor="end"]', 'x')

  it.each([
    { longest: '3.000 €', currency: 'EUR', spent: [1480, 1120, 1940], px: 6, plot: 60 },
    { longest: '3.000 CHF, an amount of the axis', currency: 'CHF', spent: [480, 120, 940], px: 6, plot: 62 },
    {
      longest: '3.000 CHF, where a letter is no whole number of units',
      currency: 'CHF',
      spent: [1480, 1120, 1940],
      px: 6.1,
      plot: 63,
    },
    { longest: '1.000.000 €', currency: 'EUR', spent: [1_480_000, 380_000, 790_000], px: 6, plot: 74 },
    {
      longest: '10.050 CHF, a rule’s figure over an axis to 6.000',
      currency: 'CHF',
      spent: [10_050, 8_010, 8_500],
      px: 6,
      plot: 68,
    },
    { longest: 'an amount that is not laid out', currency: 'CHF', spent: [1480, 1120, 1940], px: 0, plot: 60 },
  ])('holds the longest of them: $longest', ({ currency, spent, px, plot }) => {
    layOutText({ current: px })
    const { container } = render(inCurrency(currency, spent))

    // The axis, the gridlines, the rules and the average all start together, and every amount ends short of them.
    expect(plotStart(container)).toEqual(new Set([plot]))
    expect(amountsEnd(container)).toEqual(new Set([plot - 8]))
  })

  it('moves the bars, the months and the income line along with the plot', () => {
    layOutText({ current: 10 })
    const { container } = render(inCurrency('CHF', [1480, 1120, 1940]))

    // 98 to 344 for three months: the first is 41 in.
    expect(plotStart(container)).toEqual(new Set([98]))
    expect(container.querySelector(`rect.${styles.trendSpend}`)).toHaveAttribute('x', '130')
    expect(screen.getByText('Jan')).toHaveAttribute('x', '139')
    expect(container.querySelector(`path.${styles.trendIncome}`)!.getAttribute('d')).toMatch(/^M139,/)
  })

  /** A month of 1.480.000 and the rest less: "1.000.000 €" is the longest amount, 11 letters. */
  const months = (count: number) => Array.from({ length: count }, (_, i) => 1_480_000 - i * 90_000)
  it.each([
    { amounts: 'short', count: 12, px: 5, names: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec' },
    {
      amounts: 'as long as the names allow',
      count: 12,
      px: 6,
      names: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec',
    },
    { amounts: 'a little longer', count: 12, px: 6.1, names: 'J F M A M J J A S O N Dec' },
    {
      amounts: 'longer, another month picked',
      count: 12,
      px: 8,
      selected: '2026-05',
      names: 'J F M A May J J A S O N D',
    },
    {
      amounts: 'longer, the picked month not drawn',
      count: 12,
      px: 8,
      selected: '2025-05',
      names: 'J F M A M J J A S O N D',
    },
    { amounts: 'as long, over fewer months', count: 10, px: 8, names: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct' },
    { amounts: 'as long, over one month', count: 1, px: 8, names: 'Jan' },
  ])('keeps the months apart where the amounts are $amounts', ({ count, px, selected, names }) => {
    layOutText({ current: px })
    const { container } = render(inCurrency('EUR', months(count), selected))

    expect([...container.querySelectorAll('text[text-anchor="middle"]')].map((t) => t.textContent)).toEqual(
      names.split(' '),
    )
  })

  it('is measured again when the amounts are others', () => {
    layOutText({ current: 6 })
    const { container, rerender } = render(inCurrency('EUR', [1_480_000, 380_000, 790_000]))
    rerender(inCurrency('EUR', [1480, 1120, 1940]))

    expect(plotStart(container)).toEqual(new Set([60]))
  })

  it('is measured again once the app’s own font is here', async () => {
    const px = { current: 6 }
    layOutText(px)
    let arrive = () => {}
    const ready = new Promise<void>((resolve) => {
      arrive = resolve
    })
    Object.defineProperty(document, 'fonts', { value: { ready }, configurable: true })
    const { container } = render(inCurrency('CHF', [1480, 1120, 1940]))
    px.current = 7
    await act(async () => {
      arrive()
      await ready
    })

    expect(plotStart(container)).toEqual(new Set([71]))
  })
})
