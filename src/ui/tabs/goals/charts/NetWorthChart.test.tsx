import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeBars } from '#src/testing/fakeBars.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { NetWorthChart } from './NetWorthChart'
import { createHeroLegendStore } from './heroLegendStore'
import { DRAFT_LINE } from '../hiddenLines'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { computeChartDisplayData, deflatePoints, inflatePoints, inflateSeries } from './nominalTransform'
import { pointSeriesValueAt } from './checkinChartUtils'
import { planFromToday, projectNetWorth, resolveMoneyFormat, scenarioToParams } from '#src/engine/index.ts'
import { formatMoneyShort } from '../chartTheme'
import { MoneyFormatContext } from '#src/ui/hooks/moneyFormatContext.ts'
import { makeScenario } from '#src/testing/factories.ts'
import { defaultMilestones } from '#src/engine/index.ts'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import chartStyles from '#src/ui/charts/charts.module.css'
import { axisFit, dippingPlan } from '#src/testing/chartAxisFit.ts'

// A test that stubs the media query or a measurement must not leave it behind, even when it fails.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

/** Where the device keeps the Milestones switch; the lines are off without it. */
const SHOW_MILESTONES_KEY = 'exp-goals-show-milestones'

const defaultDraft = makeScenario()
const milestones = defaultMilestones()

describe('inflateSeries and deflatePoints', () => {
  it('inflates values by the given rate per year offset, and leaves year zero alone', () => {
    const series: ChartSeries[] = [{ id: 's1', color: '#000', values: [100_000_000, 100_000_000], kind: 'line' }]
    const result = inflateSeries(series, [0, 1], 0.02)
    expect(result[0]!.values[0]).toBe(100_000_000)
    expect(result[0]!.values[1]).toBe(Math.round(100_000_000 * 1.02))
    expect(inflateSeries(series, [0, 1], 0.05)[0]!.values[1]).toBe(Math.round(100_000_000 * 1.05))
  })

  it('inflates the band with the line, and leaves a series without one alone', () => {
    const series: ChartSeries[] = [
      {
        id: 'b1',
        color: '#000',
        values: [0, 100_000_000],
        kind: 'line',
        band: { lo: [0, 80_000_000], hi: [0, 120_000_000] },
      },
      { id: 's2', color: '#000', values: [0], kind: 'line' },
    ]
    const result = inflateSeries(series, [0, 1], 0.02)
    expect(result[0]!.band?.lo[1]).toBe(Math.round(80_000_000 * 1.02))
    expect(result[0]!.band?.hi[1]).toBe(Math.round(120_000_000 * 1.02))
    expect(result[1]!.band).toBeUndefined()
  })

  it('inflates what a line and its band reached before a step by the same year\u2019s factor', () => {
    const series: ChartSeries[] = [
      {
        id: 'b1',
        color: '#000',
        values: [0, 50_000_000],
        preStep: [0, 100_000_000],
        kind: 'line',
        band: { lo: [0, 40_000_000], hi: [0, 60_000_000], loPre: [0, 90_000_000], hiPre: [0, 110_000_000] },
      },
    ]
    const result = inflateSeries(series, [0, 1], 0.02)[0]!
    expect(result.preStep).toEqual([0, Math.round(100_000_000 * 1.02)])
    expect(result.band?.loPre).toEqual([0, Math.round(90_000_000 * 1.02)])
    expect(result.band?.hiPre).toEqual([0, Math.round(110_000_000 * 1.02)])
  })

  it('leaves scatter points as they are when inflating: check-ins are already nominal', () => {
    const series: ChartSeries[] = [
      { id: 'actuals', color: '#10b981', values: [], kind: 'scatter', points: [{ xIndex: 2.5, value: 200_000_000 }] },
    ]
    expect(inflateSeries(series, [], 0.02)[0]!.points?.[0]?.value).toBe(200_000_000)
  })

  it('deflates scatter points by their own fractional xIndex, and nothing else', () => {
    const series: ChartSeries[] = [
      {
        id: 'actuals',
        color: '#10b981',
        values: [],
        kind: 'scatter',
        points: [
          { xIndex: 0, value: 100_000_000 },
          { xIndex: 2.5, value: 200_000_000 },
        ],
      },
      { id: 's3', color: '#000', values: [50], kind: 'line' },
    ]
    const result = deflatePoints(series, 0.02)
    expect(result[0]!.points?.[0]?.value).toBe(100_000_000)
    expect(result[0]!.points?.[1]?.value).toBe(Math.round(200_000_000 / Math.pow(1.02, 2.5)))
    expect(result[1]!.values).toEqual([50])
    expect(result[1]!.points).toBeUndefined()
  })

  it('keeps a check-in that matches the plan level with the plan line, either way round', () => {
    // A portfolio exactly on plan must read as on plan in both views: deflating the dot
    // meets the real line, and the nominal view inflates the line up to the dot.
    const onPlanReal = 100_000_000
    const onPlanNominal = Math.round(onPlanReal * 1.02)
    const line: ChartSeries = { id: 'plan', color: '#000', values: [0, onPlanReal], kind: 'line' }
    const dot: ChartSeries = {
      id: 'actuals',
      color: '#10b981',
      values: [],
      kind: 'scatter',
      points: [{ xIndex: 1, value: onPlanNominal }],
    }
    expect(deflatePoints([dot], 0.02)[0]!.points?.[0]?.value).toBe(onPlanReal)
    expect(inflateSeries([line], [0, 1], 0.02)[0]!.values[1]).toBe(onPlanNominal)
  })
})

describe('NetWorthChart', () => {
  it('tells the chips above it what each line is worth, and lists none of them itself', () => {
    const store = createHeroLegendStore()
    const other = makeScenario({ id: 2, name: 'Path B', sortOrder: 1 })
    const { unmount } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft, other]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
        legendStore={store}
      />,
    )
    // The last year drawn, with nothing pointed at: a value for the open scenario and for the other.
    const items = store.get()
    expect(items.length).toBeGreaterThanOrEqual(2)
    expect(items.every((item) => item.valueCents != null)).toBe(true)
    expect(items.find((item) => item.scenarioId === other.id)?.label).toBe('Path B')
    expect(screen.getByText(/values in the chips above/)).toBeInTheDocument()
    expect(screen.queryByText('Path B')).not.toBeInTheDocument()

    unmount()
    expect(store.get()).toEqual([])
  })

  it("tags each line's value on the chart at the year pointed at, with the band's over and under, only where chips are above it", () => {
    const tagTexts = (store: ReturnType<typeof createHeroLegendStore> | undefined) => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft, makeScenario({ id: 2, name: 'Path B', sortOrder: 1 })]}
          draft={{ ...defaultDraft, horizonYears: 30 }}
          variant="hero"
          legendStore={store}
        />,
      )
      const svg = container.querySelector('svg[role="img"]')!
      fireEvent.keyDown(svg, { key: 'Home' })
      fireEvent.keyDown(svg, { key: 'ArrowRight' })
      const texts = [...container.querySelectorAll('svg g[aria-hidden="true"] text')].map((t) => t.textContent ?? '')
      unmount()
      return texts
    }

    const withChips = tagTexts(createHeroLegendStore())
    // A chip per line, and the band's two edges with the return each stands for.
    expect(withChips.filter((t) => / · /.test(t))).toHaveLength(2)
    expect(withChips.some((t) => /^\d+(,\d+)?(M|k)? €$|€$/.test(t) && !/ · /.test(t))).toBe(true)
    expect(tagTexts(undefined)).toEqual([])
  })

  it('tags the plan from today beside its own line, once the line has started, and not before', () => {
    const plan = makeScenario({ id: 1, name: 'Path A', planStartDate: '2024-01-01', isActive: true })
    const fromToday = planFromToday(plan, { investedCents: 160_000_00, date: '2026-01-01' }, 0.02)
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[plan]}
        draft={defaultDraft}
        activeId={null}
        variant="hero"
        fromToday={fromToday}
        legendStore={createHeroLegendStore()}
      />,
    )
    const svg = container.querySelector('svg[role="img"]')!
    const todayChips = () =>
      [...container.querySelectorAll('svg rect')].filter((r) => /valueTagToday/.test(r.getAttribute('class') ?? ''))
        .length
    // Before the check-in the plan from today does not exist yet.
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(todayChips()).toBe(0)
    fireEvent.keyDown(svg, { key: 'End' })
    expect(todayChips()).toBe(1)
  })

  it('keeps its own legend when no chips are reading it', () => {
    render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft, makeScenario({ id: 2, name: 'Path B', sortOrder: 1 })]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
      />,
    )
    expect(screen.queryByText(/values in the chips above/)).not.toBeInTheDocument()
    expect(screen.getByText('Path B')).toBeInTheDocument()
  })

  it('cuts the hero projection at the chosen window', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
      />,
    )
    const lastLabel = () => {
      const texts = [...container.querySelectorAll('text')].map((t) => t.textContent ?? '')
      return texts
        .filter((t) => /^\d+$/.test(t))
        .map(Number)
        .sort((a, b) => a - b)
        .pop()
    }
    expect(lastLabel()).toBe(30)

    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    expect(lastLabel()).toBe(5)

    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(lastLabel()).toBe(30)
  })

  it('falls back to the whole horizon when the chosen window is no longer offered', () => {
    const { container, rerender } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
      />,
    )
    const lastLabel = () => {
      const texts = [...container.querySelectorAll('text')].map((t) => t.textContent ?? '')
      return texts
        .filter((t) => /^\d+$/.test(t))
        .map(Number)
        .sort((a, b) => a - b)
        .pop()
    }
    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    expect(lastLabel()).toBe(5)

    rerender(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 4 }}
        variant="hero"
      />,
    )
    // No window can cut a four-year horizon, so the picker goes entirely, and the chart
    // draws the whole horizon rather than a stale five-year cut or nothing at all.
    expect(screen.queryByRole('radiogroup', { name: 'Projection window' })).not.toBeInTheDocument()
    expect(container.querySelectorAll('path').length).toBeGreaterThan(0)
    expect(lastLabel()).toBe(4)

    // With shorter windows still on offer, the lost one falls back to All, not to a
    // window that happens to be first.
    rerender(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: '20Y' }))
    rerender(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 8 }}
        variant="hero"
      />,
    )
    expect(screen.queryByRole('radio', { name: '20Y' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'All' })).toBeChecked()
    expect(lastLabel()).toBe(8)
  })

  it('offers windows for the longest drawn horizon, not only the draft', () => {
    const long = makeScenario({ id: 9, name: 'Long', horizonYears: 40 })
    render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[long]}
        draft={{ ...defaultDraft, horizonYears: 5 }}
        variant="hero"
        activeId={null}
      />,
    )
    expect(screen.getByRole('radio', { name: '20Y' })).toBeInTheDocument()
  })

  it('blanks the legend values, rather than showing zero, when a window drops the hovered year', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30 }}
        variant="hero"
      />,
    )
    const svg = container.querySelector('svg')!
    fireEvent.keyDown(svg, { key: 'End' })
    const values = () => [...container.querySelectorAll('[class*="value"]')].map((el) => el.textContent ?? '')
    // The draft's row shows year 30's figure once a year is focused.
    expect(values().length).toBeGreaterThan(0)
    expect(values().some((v) => v !== '')).toBe(true)

    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    // The rows are still there, and every one is blank: not zero, not the old figure.
    expect(values().length).toBeGreaterThan(0)
    expect(values().every((v) => v === '')).toBe(true)
  })

  describe('scenarios with different horizons', () => {
    // The scenario being edited can be given a horizon of its own, longer or shorter than the saved ones.
    const short = makeScenario({ id: 1, name: 'Short', horizonYears: 10, color: '#10b981', sortOrder: 0 })
    const draft = { ...defaultDraft, horizonYears: 30 }
    const hero = { milestones, scenarios: [short], draft, activeId: null, variant: 'hero' as const }

    /**
     * How many points each drawn line has, in the order they are drawn: the saved scenarios, then
     * the draft. A path of one point is a marker, not a line, and a reference curve is not one of the lines.
     */
    const pointCounts = (container: HTMLElement) =>
      [...container.querySelectorAll('path[fill="none"]:not([class*="refLine"])')]
        .map((p) => (p.getAttribute('d') ?? '').match(/[ML]/g)?.length ?? 0)
        .filter((count) => count > 1)

    it('draws each line only as far as its own horizon, not down to zero after it', () => {
      const { container } = render(<NetWorthChart {...hero} />)

      // Years 0 to 10 for the short one, 0 to 30 for the draft.
      expect(pointCounts(container)).toEqual([11, 31])
    })

    it('keeps the axis as long as the longest horizon, in either order', () => {
      const long = makeScenario({ id: 2, name: 'Long', horizonYears: 30, sortOrder: 0 })
      const { container } = render(
        <NetWorthChart {...hero} scenarios={[long]} draft={{ ...defaultDraft, horizonYears: 10 }} />,
      )

      expect(pointCounts(container)).toEqual([31, 11])
      const labels = [...container.querySelectorAll('text')]
        .map((t) => t.textContent ?? '')
        .filter((t) => /^\d+$/.test(t))
      expect(Math.max(...labels.map(Number))).toBe(30)
    })

    it('shows a dash in the legend, not zero, for a scenario that ended before the focused year', () => {
      const { container } = render(<NetWorthChart {...hero} />)
      fireEvent.keyDown(container.querySelector('svg[role="img"]')!, { key: 'End' })

      const rows = [...container.querySelectorAll('li')].map((li) => li.textContent ?? '')
      expect(rows.find((r) => r.startsWith('Short'))).toBe('Short-')
      // The scenario that does reach year 30 still shows its figure.
      expect(rows.find((r) => r.includes('(editing)'))).toMatch(/\d/)
    })

    it('shows the figure of a scenario in a year it does reach', () => {
      const { container } = render(<NetWorthChart {...hero} />)
      fireEvent.keyDown(container.querySelector('svg[role="img"]')!, { key: 'Home' })

      const rows = [...container.querySelectorAll('li')].map((li) => li.textContent ?? '')
      expect(rows.find((r) => r.startsWith('Short'))).toMatch(/\d/)
    })

    it('gives a scenario a dash in the tooltip for a year past its horizon, as the list under the chart does', () => {
      const { container } = render(
        <NetWorthChart milestones={milestones} scenarios={[short]} draft={draft} activeId={null} />,
      )
      const svg = container.querySelector('svg[role="img"]')!
      svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect

      fireEvent.keyDown(svg, { key: 'Home' })
      expect(screen.getByRole('tooltip')).toHaveTextContent('Short')

      fireEvent.keyDown(svg, { key: 'End' })
      const tooltip = screen.getByRole('tooltip')
      expect(tooltip).toHaveTextContent('Year 30')
      const shortRow = within(tooltip).getByText('Short').closest('li')!
      expect(shortRow).toHaveTextContent(/^Short-$/)
      expect(tooltip).toHaveTextContent('(editing)')
    })
  })

  it('does not stretch the axis to a far-off FI target, in any window, and marks it on the top edge', () => {
    const { container } = render(
      <NetWorthChart
        milestones={[]}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30, annualSpendCents: 4_000_000_00, safeWithdrawalRate: 0.04 }}
        variant="hero"
      />,
    )
    const yLabels = () =>
      [...container.querySelectorAll('text[text-anchor="end"]')].map((t) => t.textContent ?? '').join('|')
    // A 100M target over a plan that reaches a few million: it would set the axis if drawn.
    expect(yLabels()).not.toMatch(/100,0+M/)
    expect(screen.getByText('FI 100,00M €')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    expect(yLabels()).not.toMatch(/100,0+M/)
    expect(screen.getByText('FI 100,00M €')).toBeInTheDocument()
    // The marker's title is not read out of an image, so the chart's own name carries the target.
    expect(container.querySelector('title')?.textContent).toMatch(/is above the top of this chart/)
    expect(
      screen.getByRole('img', {
        name: /Invested portfolio projection by year\. The FI target, 100,00M .*, is above the top of this chart\./,
      }),
    ).toBeInTheDocument()
  })

  it('still draws an FI target the plan gets within reach of, with no marker', () => {
    const realEnd = projectNetWorth(scenarioToParams(defaultDraft, 0.02)).at(-1)!.investedCents
    const spend = Math.round(realEnd * 1.05 * 0.04)
    const { container } = render(
      <NetWorthChart
        milestones={[]}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 30, annualSpendCents: spend, safeWithdrawalRate: 0.04 }}
        variant="hero"
      />,
    )
    expect(container.querySelectorAll(`line.${chartStyles.refLine}`)).toHaveLength(1)
    expect(screen.queryByText(/^FI /)).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Invested portfolio projection by year' })).toBeInTheDocument()
  })

  it('offers no window buttons for a horizon the shortest window would not cut', () => {
    render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={{ ...defaultDraft, horizonYears: 5 }}
        variant="hero"
      />,
    )
    expect(screen.queryByRole('radio', { name: 'All' })).not.toBeInTheDocument()
  })

  it('lists a hidden scenario dimmed in the legend and toggles it from there', () => {
    const shown = makeScenario({ id: 1, name: 'Path A' })
    const hidden = makeScenario({ id: 2, name: 'Path B' })
    const onToggleVisible = vi.fn()
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[shown, hidden]}
        hiddenIds={new Set([2])}
        onToggleVisible={onToggleVisible}
        draft={defaultDraft}
        activeId={null}
        variant="hero"
      />,
    )
    // The shown scenario and the draft draw a line each; the hidden one draws none.
    expect(container.querySelectorAll('path').length).toBeGreaterThanOrEqual(2)
    const hide = screen.getByRole('button', { name: 'Hide Path A on chart' })
    expect(hide).toHaveAttribute('aria-pressed', 'true')
    const show = screen.getByRole('button', { name: 'Show Path B on chart' })
    expect(show).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(show)
    expect(onToggleVisible).toHaveBeenCalledWith(2)
    fireEvent.click(hide)
    expect(onToggleVisible).toHaveBeenCalledWith(1)
    // The line being edited can be hidden too; it has no saved scenario's id, so it has a key of its own.
    fireEvent.click(screen.getByRole('button', { name: /^Hide .*\(editing\) on chart$/ }))
    expect(onToggleVisible).toHaveBeenCalledWith(DRAFT_LINE)
  })

  it('keeps a hidden scenario in its place in the legend', () => {
    const a = makeScenario({ id: 1, name: 'Path A' })
    const b = makeScenario({ id: 2, name: 'Path B' })
    const c = makeScenario({ id: 3, name: 'Path C' })
    render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[a, b, c]}
        hiddenIds={new Set([1])}
        onToggleVisible={vi.fn()}
        draft={defaultDraft}
        activeId={null}
        variant="hero"
      />,
    )
    const rows = screen.getAllByRole('button', { name: /on chart$/ }).map((el) => el.getAttribute('aria-label'))
    // Hidden or not, A stays first; hiding it must not shuffle B and C up a row.
    expect(rows).toEqual([
      'Show Path A on chart',
      'Hide Path B on chart',
      'Hide Path C on chart',
      'Hide Scenario (editing) on chart',
    ])
  })

  it("draws the plan from today as a dotted line in the plan's colour, with a legend row", () => {
    const plan = makeScenario({ id: 1, name: 'Path A', color: '#123456', planStartDate: '2024-01-01', isActive: true })
    const fromToday = planFromToday(plan, { investedCents: 160_000_00, date: '2026-01-01' }, 0.02)
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[plan]}
        draft={defaultDraft}
        activeId={null}
        variant="hero"
        fromToday={fromToday}
      />,
    )
    const dotted = [...container.querySelectorAll('path')].filter((p) => p.getAttribute('stroke-dasharray') === '2 4')
    expect(dotted).toHaveLength(1)
    expect(dotted[0]!.getAttribute('style')).toContain('var(--exp-plan)')
    // A line, not readings: no markers along it.
    expect(container.querySelector('svg[role="img"]')!.querySelectorAll('circle')).toHaveLength(0)
    expect(screen.getByText('Path A, from today')).toBeInTheDocument()
    // Not a scenario of its own, so nothing to hide.
    expect(screen.queryByRole('button', { name: /from today on chart/ })).not.toBeInTheDocument()
  })

  it('reads the plan from today at the last year of the axis and of a window, and says where it has not started', () => {
    const plan = makeScenario({ id: 1, name: 'Path A', planStartDate: '2024-01-01', isActive: true })
    // Half a year past a whole one, so its steps fall between the axis' years, not on them.
    const fromToday = planFromToday(plan, { investedCents: 160_000_00, date: '2026-07-01' }, 0.02)
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[plan]}
        draft={defaultDraft}
        activeId={null}
        variant="hero"
        fromToday={fromToday}
      />,
    )
    const svg = container.querySelector('svg[role="img"]')!
    const row = () => screen.getByText('Path A, from today').closest('li')!
    fireEvent.keyDown(svg, { key: 'End' })
    expect(row().textContent).toMatch(/\d/)
    fireEvent.click(screen.getByRole('radio', { name: '10Y' }))
    fireEvent.keyDown(svg, { key: 'End' })
    expect(row().textContent).toMatch(/\d/)
    // Before the check-in the line has not started: a dash, not an empty row.
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(row().textContent).toContain('-')
    expect(row().textContent).not.toMatch(/\d/)
  })

  it('reads the from-today line off its segment for the legend and the tooltip', () => {
    const points = [
      { xIndex: 2.5, value: 100 },
      { xIndex: 3.5, value: 200 },
    ]
    expect(pointSeriesValueAt(points, 3)).toBe(150)
    expect(pointSeriesValueAt(points, 2.5)).toBe(100)
    // Before the check-in the plan from today does not exist yet.
    expect(pointSeriesValueAt(points, 1)).toBeNull()
    expect(pointSeriesValueAt([], 1)).toBeNull()
  })

  it('reads the value after a step on the day of it, not the one before, which the drop is from', () => {
    // 500 on the way up to a payment, 200 once it is made, both at x = 4.
    const points = [
      { xIndex: 0, value: 100 },
      { xIndex: 4, value: 500 },
      { xIndex: 4, value: 200 },
      { xIndex: 6, value: 300 },
    ]
    expect(pointSeriesValueAt(points, 4)).toBe(200)
    expect(pointSeriesValueAt(points, 3.9)).toBe(490)
    expect(pointSeriesValueAt(points, 5)).toBe(250)
    expect(pointSeriesValueAt(points, 6)).toBe(300)
    expect(pointSeriesValueAt(points, 0)).toBe(100)
  })

  it("inflates a real point series by each point's own year in the nominal view", () => {
    const series: ChartSeries[] = [
      { id: 'from-today', color: '#000', values: [], kind: 'scatter', points: [{ xIndex: 2, value: 100_000_000 }] },
    ]
    expect(inflatePoints(series, 0.02)[0]!.points?.[0]?.value).toBe(Math.round(100_000_000 * 1.02 ** 2))
    const shown = computeChartDisplayData([], [], [0, 1, 2], true, 0.02, null, null, series)
    expect(shown.displayRealPoints[0]!.points?.[0]?.value).toBe(Math.round(100_000_000 * 1.02 ** 2))
    const real = computeChartDisplayData([], [], [0, 1, 2], false, 0.02, null, null, series)
    expect(real.displayRealPoints[0]!.points?.[0]?.value).toBe(100_000_000)
  })

  it('renders without crashing with default props', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        dirty={false}
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('renders extraSeries overlaid on the chart', () => {
    const extra: ChartSeries = {
      id: 'actuals',
      color: '#10b981',
      values: [],
      kind: 'scatter',
      points: [{ xIndex: 1, value: 50_000_000 }],
    }
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        extraSeries={[extra]}
      />,
    )
    const circles = container.querySelectorAll('circle')
    expect(circles.length).toBeGreaterThanOrEqual(1)
  })

  it('renders today marker when todayIndex is provided', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        todayIndex={2}
      />,
    )
    // SVG line elements are rendered for today marker and grid
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('renders hero variant with taller height', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(Number(svg!.getAttribute('viewBox')?.split(' ')[3] ?? 0)).toBeGreaterThan(200)
  })

  it('draws the hero over three light solid gridlines at most, and a small chart over the usual dashes', () => {
    const lines = (variant: 'hero' | 'default') => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant={variant}
        />,
      )
      const grid = [...container.querySelectorAll(`line.${chartStyles.gridLine}`)]
      const solid = grid.filter((line) => line.classList.contains(chartStyles.gridLineSolid!))
      const labels = container.querySelectorAll(`text.${chartStyles.yLabel}`).length
      unmount()
      return { grid: grid.length, solid: solid.length, labels }
    }
    const hero = lines('hero')
    expect(hero.labels).toBeLessThanOrEqual(3)
    expect(hero.solid).toBe(hero.grid)
    const small = lines('default')
    expect(small.labels).toBeGreaterThan(3)
    expect(small.solid).toBe(0)
  })

  it('draws the hero taller on a wide screen, where it has the page to itself, than on a phone', () => {
    const height = (narrow: boolean) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: narrow && query === '(max-width: 899px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }))
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant="hero"
        />,
      )
      const h = Number(container.querySelector('svg')!.getAttribute('viewBox')?.split(' ')[3] ?? 0)
      unmount()
      return h
    }
    expect(height(false)).toBeGreaterThan(height(true))
  })

  it('sets the hero legend side by side on a wide screen and one row under another on a phone', () => {
    const legendClass = (narrow: boolean) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: narrow && query === '(max-width: 899px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }))
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant="hero"
        />,
      )
      const cls = container.querySelector('ul')!.className
      unmount()
      return cls
    }
    expect(legendClass(false)).toContain('chips')
    expect(legendClass(true)).not.toContain('chips')
  })

  it('shows a card on a phone for every press, while the list under the chart reads the same year', () => {
    const media = (matches: boolean) =>
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    const heroProps = {
      milestones,
      scenarios: [defaultDraft],
      draft: defaultDraft,
      activeId: defaultDraft.id,
      variant: 'hero' as const,
    }
    media(true)
    const io = installFakeIntersectionObserver()
    const { container, unmount } = render(<NetWorthChart {...heroProps} />)
    const svg = container.querySelector('svg[role="img"]')!
    const legend = container.querySelector('ul:not([data-line-chips])')!.parentElement!
    // Room above the chart: jsdom lays nothing out, so an unmocked rect reads as {0,0,0,0}, which the card would read
    // as no room above. This test is about when the card shows, not which side it takes.
    svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    // The one observer is the card's, on its chart.
    const chartIs = (ratio: number) => act(() => io.emit(ratio, 0))

    fireEvent.keyDown(svg, { key: 'Home' })
    chartIs(0.8)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 0')
    expect(legend).toHaveTextContent('Year 0')
    // The chart scrolls away: the card goes with it, and the list still reads the year.
    chartIs(0.1)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(legend).toHaveTextContent('Year 0')
    chartIs(0.8)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 0')
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    unmount()
    // On a wide screen the chips above the chart are the readout: nothing is observed or floats.
    media(false)
    const wide = render(<NetWorthChart {...heroProps} />)
    expect(io.live()).toHaveLength(0)
    fireEvent.keyDown(wide.container.querySelector('svg[role="img"]')!, { key: 'Home' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('keeps its card above the chart, scrolling its rows, where it does not fit there', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    installFakeBars()
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(300)
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    const svg = container.querySelector('svg[role="img"]')!
    // 200px above the chart, header included, 278px below it, and a 300px card: a card free to choose goes below. This
    // one stays above, capped, so `dockBelow: false` made it from variantProps through LinearChart to the panel.
    svg.parentElement!.getBoundingClientRect = () => ({ top: 200, bottom: 430, height: 230 }) as DOMRect
    fireEvent.keyDown(svg, { key: 'Home' })
    const card = screen.getByRole('tooltip')
    expect(card).toHaveClass(chartStyles.tooltipAbove!, chartStyles.tooltipScrollable!)
    expect(card.style.maxHeight).toBe('194px')
  })

  it('renders without crashing in the nominal view', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        variant="hero"
        nominalMode
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it("says the purchase breakdown is in the plan's euros in the Nominal view, where the legend values above it are inflated", () => {
    const buys = makeScenario({ housePurchaseYear: 5 })
    const stepToPurchase = (nominalMode: boolean) => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={[]}
          scenarios={[buys]}
          draft={buys}
          activeId={buys.id}
          variant="hero"
          nominalMode={nominalMode}
        />,
      )
      const svg = container.querySelector('svg[role="img"]')!
      fireEvent.keyDown(svg, { key: 'Home' })
      for (let i = 0; i < 5; i++) fireEvent.keyDown(svg, { key: 'ArrowRight' })
      const shown = {
        breakdown: screen.queryByText('Start of year') !== null,
        note: screen.queryByText(/in the plan's euros, not in the Nominal values/) !== null,
      }
      unmount()
      return shown
    }

    expect(stepToPurchase(false)).toEqual({ breakdown: true, note: false })
    expect(stepToPurchase(true)).toEqual({ breakdown: true, note: true })
  })

  it("fits each view to its own plan, so today's money is not stretched to the nominal height", () => {
    const axisTop = (nominalMode: boolean) => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={[]}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant="hero"
          nominalMode={nominalMode}
        />,
      )
      const labels = [...container.querySelectorAll('text[text-anchor="end"]')].map((t) => t.textContent ?? '')
      unmount()
      const cents = labels.flatMap((l) => {
        // The axis writes its decimals with the format's mark, a comma in the default one.
        const m = /^([\d.,]+)([KM])/.exec(l)
        return m ? [Number(m[1]!.replace(',', '.')) * (m[2] === 'M' ? 1e6 : 1e3)] : []
      })
      return Math.max(...cents)
    }
    expect(axisTop(false)).toBeLessThan(axisTop(true))
  })

  it('draws only the milestones within reach of what is drawn in this view', () => {
    localStorage.setItem(SHOW_MILESTONES_KEY, 'on')
    const realEnd = projectNetWorth(scenarioToParams(defaultDraft, 0.02)).at(-1)!.investedCents
    // On the account the plan ends at 1,02^30 (1,81) times its end in the plan's money, so a milestone
    // a little above that end is reached, and one at two and a half times is not.
    const near = Math.round(realEnd * 1.1)
    const far = Math.round(realEnd * 2.5)
    const { container } = render(
      <NetWorthChart
        milestones={[near, far].map((amountCents) => ({ amountCents, label: '' }))}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    expect(container.querySelectorAll(`path.${chartStyles.refLine}`)).toHaveLength(1)
    expect(container.querySelectorAll(`line.${chartStyles.refLine}`)).toHaveLength(0)
  })

  it("draws the nominal view at the owner's assumed inflation", () => {
    // The chart has no rate of its own: the same plan is drawn higher at a higher inflation.
    const top = (rate: number) => {
      const { container, unmount } = render(
        <AssumedInflationContext.Provider value={rate}>
          <NetWorthChart
            milestones={milestones}
            scenarios={[defaultDraft]}
            draft={defaultDraft}
            activeId={defaultDraft.id}
            variant="hero"
            nominalMode
          />
        </AssumedInflationContext.Provider>,
      )
      const labels = [...container.querySelectorAll('text')].map((t) => t.textContent ?? '')
      unmount()
      return labels.join('|')
    }
    expect(top(0.06)).not.toBe(top(0.02))
  })

  it('previews the nominal view at another rate, and only there', () => {
    const drawing = (
      nominalMode: boolean,
      viewInflation?: number,
    ) => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant="hero"
          nominalMode={nominalMode}
          viewInflation={viewInflation}
        />,
      )
      const text = [...container.querySelectorAll('text')].map((t) => t.textContent ?? '').join('|')
      const paths = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '').join('|')
      unmount()
      return { text, paths }
    }
    // The saved rate is 2%. A previewed 6% draws the plan higher, and the chart grows its axis to fit it.
    expect(drawing(true, 0.06).paths).not.toBe(drawing(true).paths)
    expect(drawing(true, 0.06).text).not.toBe(drawing(true).text)
    // A lower preview draws the plan lower against the same axis, so the labels do not move.
    expect(drawing(true, 0.0).paths).not.toBe(drawing(true).paths)
    expect(drawing(true, 0.0).text).toBe(drawing(true).text)
    // In Today's money the plan is not inflated, so a rate left over from a preview does nothing.
    expect(drawing(false, 0.06)).toEqual(drawing(false))
  })

  it('draws a previewed rate as the plan projected at that rate, not the saved plan drawn higher', () => {
    // The monthly amount is euros as sent, so a plan at 6% inflation is a different real line from the one
    // at 2%. Previewing 6% over a saved 2% must draw what a saved 6% draws (the axis grows to fit it).
    const draw = (
      saved: number,
      nominalMode: boolean,
      viewInflation?: number,
    ) => {
      const { container, unmount } = render(
        <AssumedInflationContext.Provider value={saved}>
          <NetWorthChart
            milestones={milestones}
            scenarios={[defaultDraft]}
            draft={defaultDraft}
            activeId={defaultDraft.id}
            variant="hero"
            nominalMode={nominalMode}
            viewInflation={viewInflation}
          />
        </AssumedInflationContext.Provider>,
      )
      const paths = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '').join('|')
      const text = [...container.querySelectorAll('text')].map((t) => t.textContent ?? '').join('|')
      unmount()
      return { paths, text }
    }
    expect(draw(0.02, true, 0.06)).toEqual(draw(0.06, true))
    expect(draw(0.02, true, 0.06)).not.toEqual(draw(0.02, true))
  })

  it('renders uncertainty band path on hero variant', () => {
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    const paths = container.querySelectorAll('path')
    expect(paths.length).toBeGreaterThanOrEqual(2)
  })

  it('inflates the band with the line in the nominal view', () => {
    const bandPath = (nominalMode: boolean) => {
      const { container, unmount } = render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          activeId={defaultDraft.id}
          variant="hero"
          nominalMode={nominalMode}
        />,
      )
      // The band is drawn first, as a filled area rather than a stroke.
      const d = container.querySelector('path')?.getAttribute('d')
      unmount()
      return d
    }
    // The nominal band is inflated year by year with the line, so its outline is a different shape.
    expect(bandPath(true)).not.toBe(bandPath(false))
  })

  it('does not render uncertainty band on default variant', () => {
    const { container: hero } = render(
      <NetWorthChart scenarios={[defaultDraft]} draft={defaultDraft} milestones={milestones} variant="hero" />,
    )
    const { container: def } = render(
      <NetWorthChart scenarios={[defaultDraft]} draft={defaultDraft} milestones={milestones} variant="default" />,
    )
    expect(hero.querySelectorAll('path').length).toBeGreaterThan(def.querySelectorAll('path').length)
  })

  it('renders FI target reference line when FI target is not an existing milestone', () => {
    const scenario = makeScenario({ annualSpendCents: 2_400_000, safeWithdrawalRate: 0.04 })
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[scenario]}
        draft={scenario}
        activeId={scenario.id}
        variant="hero"
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('does not add FI reference line when annualSpendCents is 0', () => {
    const scenario = makeScenario({ annualSpendCents: 0, safeWithdrawalRate: 0.04 })
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[scenario]}
        draft={scenario}
        activeId={scenario.id}
        variant="hero"
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('renders life event diamond markers on hero chart', () => {
    const scenario = makeScenario({
      lifeEvents: [
        { year: 3, amountCents: 10_000_000, label: 'Bonus' },
        { year: 7, amountCents: -5_000_000, label: 'Car' },
      ],
    })
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[scenario]}
        draft={scenario}
        activeId={scenario.id}
        variant="hero"
      />,
    )
    const polygons = container.querySelectorAll('polygon')
    expect(polygons.length).toBeGreaterThanOrEqual(2)
  })

  describe('the key to the marks on the hero chart', () => {
    const hero = (
      scenario = makeScenario(),
      extraSeries: ChartSeries[] = [],
    ) =>
      render(
        <NetWorthChart
          milestones={milestones}
          scenarios={[scenario]}
          draft={scenario}
          activeId={scenario.id}
          variant="hero"
          extraSeries={extraSeries}
        />,
      )

    it('names a life event that brings money in and one that takes it out, and nothing else', () => {
      hero(
        makeScenario({
          lifeEvents: [
            { year: 3, amountCents: 10_000_000, label: 'Bonus' },
            { year: 7, amountCents: -5_000_000, label: 'Car' },
          ],
        }),
      )
      const key = screen.getByRole('list', { name: 'Marks on the chart' })
      expect(key).toHaveTextContent('Life event, money in')
      expect(key).toHaveTextContent('Life event, money out')
      expect(key).not.toHaveTextContent('Check-in')
    })

    it('names only the kind of life event that is drawn', () => {
      hero(makeScenario({ lifeEvents: [{ year: 3, amountCents: -5_000_000, label: 'Car' }] }))
      const key = screen.getByRole('list', { name: 'Marks on the chart' })
      expect(key).toHaveTextContent('Life event, money out')
      expect(key).not.toHaveTextContent('money in')
    })

    it('names the check-in dots when they are drawn', () => {
      hero(makeScenario(), [
        {
          id: 'actuals-overlay',
          color: 'var(--color-text)',
          values: [],
          kind: 'scatter',
          points: [{ xIndex: 1.2, value: 20_000_000 }],
        },
      ])
      expect(screen.getByRole('list', { name: 'Marks on the chart' })).toHaveTextContent('Check-in')
    })

    it('has no key when there are no marks to explain', () => {
      hero(makeScenario({ lifeEvents: [] }))
      expect(screen.queryByRole('list', { name: 'Marks on the chart' })).not.toBeInTheDocument()
    })

    it('leaves the small chart without one', () => {
      const scenario = makeScenario({ lifeEvents: [{ year: 3, amountCents: 10_000_000, label: 'Bonus' }] })
      render(<NetWorthChart milestones={milestones} scenarios={[scenario]} draft={scenario} activeId={scenario.id} />)
      expect(screen.queryByRole('list', { name: 'Marks on the chart' })).not.toBeInTheDocument()
    })
  })

  it('draws a pale preset colour in a darker ink, so its line reads on the card', () => {
    const scenario = makeScenario({ color: '#f59e0b' })
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[scenario]}
        draft={scenario}
        activeId={scenario.id}
        variant="hero"
      />,
    )
    const strokes = [...container.querySelectorAll('svg path')].map(
      (p) => (p as SVGElement).getAttribute('style') ?? '',
    )
    expect(strokes.some((s) => s.includes('light-dark('))).toBe(true)
    expect(strokes.some((s) => s.includes('#f59e0b)'))).toBe(false)
  })

  it('draws a reference line for a milestone the projection gets near', () => {
    localStorage.setItem(SHOW_MILESTONES_KEY, 'on')
    const { container } = render(
      <NetWorthChart
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        milestones={[{ amountCents: 10_000_000, label: '' }]}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    expect(container.querySelectorAll(`.${chartStyles.refLine}`)).toHaveLength(1)
  })

  it('draws a milestone as a curve in Purchasing power and as a flat line in Nominal, in the money each view is in', () => {
    localStorage.setItem(SHOW_MILESTONES_KEY, 'on')
    const render1 = (nominalMode: boolean) =>
      render(
        <NetWorthChart
          scenarios={[defaultDraft]}
          draft={defaultDraft}
          milestones={[{ amountCents: 10_000_000, label: '' }]}
          activeId={defaultDraft.id}
          variant="hero"
          nominalMode={nominalMode}
        />,
      ).container
    // An amount on the account falls by the inflation in the plan's money, so it is a curve there.
    const real = render1(false)
    expect(real.querySelectorAll(`path.${chartStyles.refLine}`)).toHaveLength(1)
    expect(real.querySelectorAll(`line.${chartStyles.refLine}`)).toHaveLength(0)
    // In euros on the account it stays where it is.
    const nominal = render1(true)
    expect(nominal.querySelectorAll(`line.${chartStyles.refLine}`)).toHaveLength(1)
    expect(nominal.querySelectorAll(`path.${chartStyles.refLine}`)).toHaveLength(0)
  })

  it('drops a milestone far above the projection so it cannot flatten the chart', () => {
    const { container } = render(
      <NetWorthChart
        scenarios={[defaultDraft]}
        draft={defaultDraft}
        milestones={[{ amountCents: 5_000_000_000, label: 'Moonshot' }]}
        activeId={defaultDraft.id}
        variant="hero"
      />,
    )
    expect(container.querySelectorAll(`.${chartStyles.refLine}`)).toHaveLength(0)
  })

  it('does not add FI reference line when FI target matches an existing milestone', () => {
    const scenario = makeScenario({ annualSpendCents: 4_000_000, safeWithdrawalRate: 0.04 })
    const { container } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[scenario]}
        draft={scenario}
        activeId={scenario.id}
        variant="hero"
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })
})

describe('computeChartDisplayData', () => {
  const years = [0, 1, 2, 3]
  const plan: ChartSeries = { id: 'plan', color: '#6366f1', values: [100_000_00, 110_000_00, 120_000_00, 130_000_00] }
  const dot: ChartSeries = {
    id: 'actuals',
    color: '#10b981',
    values: [],
    kind: 'scatter',
    points: [{ xIndex: 2, value: 104_040_00 }],
  }

  it('deflates the dots and inflates the plan by the one rate it is given', () => {
    const rate = 0.05
    // Today's money: the dots come back by the rate, the plan is left as it is.
    const real = computeChartDisplayData([plan], [dot], years, false, rate)
    expect(real.displayExtraSeries[0]!.points![0]!.value).toBe(Math.round(104_040_00 / 1.05 ** 2))
    expect(real.displaySeries[0]!.values).toEqual(plan.values)
    // Nominal: the plan goes up by the same rate and the dots, already nominal, stay.
    const nominal = computeChartDisplayData([plan], [dot], years, true, rate)
    expect(nominal.displaySeries[0]!.values[2]).toBe(Math.round(120_000_00 * 1.05 ** 2))
    expect(nominal.displayExtraSeries[0]!.points![0]!.value).toBe(104_040_00)
  })

  it('counts the value a line reaches before a step as the highest it draws, in both views', () => {
    // A house payment takes the year down from 150 to 60, but the line climbs to 150 first.
    const stepped: ChartSeries = {
      ...plan,
      values: [100_000_00, 110_000_00, 60_000_00, 70_000_00],
      preStep: [100_000_00, 110_000_00, 150_000_00, 70_000_00],
    }
    const real = computeChartDisplayData([stepped], [], years, false, 0.02)
    expect(real.drawnMax).toBe(150_000_00)
    const nominal = computeChartDisplayData([stepped], [], years, true, 0.02)
    expect(nominal.drawnMax).toBe(Math.round(150_000_00 * 1.02 ** 2))
    expect(nominal.yDomainMax).toBe(Math.round(150_000_00 * 1.02 ** 2))
  })

  it("draws a previewed rate but keeps the axis floor at the saved rate's, and the dots as they are", () => {
    const saved = computeChartDisplayData([plan], [dot], years, true, 0.02)
    const preview = computeChartDisplayData([plan], [dot], years, true, 0.02, null, 0.06)

    expect(preview.displaySeries[0]!.values[3]).toBe(Math.round(130_000_00 * 1.06 ** 3))
    expect(preview.displaySeries[0]!.values).not.toEqual(saved.displaySeries[0]!.values)
    // The scale holds still whatever is previewed; the chart grows it only if a line no longer fits.
    expect(preview.yDomainMax).toBe(saved.yDomainMax)
    expect(preview.displayExtraSeries[0]!.points![0]!.value).toBe(104_040_00)
    // A preview rate equal to the saved one is not a change.
    expect(computeChartDisplayData([plan], [dot], years, true, 0.02, null, 0.02)).toEqual(saved)
  })

  it('reads the axis floor from the lines projected at the saved rate when it is given them', () => {
    // `previewed` is the plan projected at 6%: the plan the axis was built for is the 2% one.
    const previewed: ChartSeries = { ...plan, values: [100_000_00, 108_000_00, 116_000_00, 124_000_00] }
    const savedHeight = computeChartDisplayData([plan], [dot], years, true, 0.02).yDomainMax
    const shown = computeChartDisplayData([previewed], [dot], years, true, 0.02, null, 0.06, [], [plan])

    // Drawn at the previewed rate from the previewed projection...
    expect(shown.displaySeries[0]!.values[3]).toBe(Math.round(124_000_00 * 1.06 ** 3))
    // ...against the height the saved rate gives the saved projection.
    expect(shown.yDomainMax).toBe(savedHeight)
  })

  it('has no rate of its own to fall back on', () => {
    // A different rate moves both, so nothing in the chart is fixed at 2%.
    const at = (rate: number) =>
      computeChartDisplayData([plan], [dot], years, false, rate).displayExtraSeries[0]!.points![0]!.value
    expect(at(0.08)).toBeLessThan(at(0.02))
  })
})

describe('NetWorthChart money label', () => {
  const draft: typeof defaultDraft = { ...defaultDraft, planStartDate: '2026-01-01' }
  const stubWidth = (narrow: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: narrow && query === '(max-width: 899px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    }))
  const renderHero = (
    props: { nominalMode?: boolean; variant?: 'hero' | 'default'; draft?: typeof defaultDraft } = {},
  ) =>
    render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[props.draft ?? draft]}
        draft={props.draft ?? draft}
        activeId={(props.draft ?? draft).id}
        variant={props.variant ?? 'hero'}
        nominalMode={props.nominalMode ?? false}
      />,
    )

  const eyebrow = (text: string) => screen.getByText(`Invested portfolio projection, ${text}`)

  it("names the chart and the plan's euros above the wide hero's title, which says what the plan comes to", () => {
    stubWidth(false)
    renderHero()
    expect(eyebrow('in 2026 euros')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/^Scenario reaches .+ invested in 30 years$/)
  })

  it("names the account's euros in the Nominal view", () => {
    stubWidth(false)
    renderHero({ nominalMode: true })
    expect(eyebrow('in euros on your account in each year')).toBeInTheDocument()
    expect(screen.queryByText(/in 2026 euros/)).not.toBeInTheDocument()
  })

  it("names today's euros for a plan with no start date", () => {
    stubWidth(false)
    renderHero({ draft: { ...defaultDraft, planStartDate: null } })
    expect(eyebrow("in today's euros")).toBeInTheDocument()
  })

  it("says it with the phone's title, and folds what the marks mean under the chart, word for word", () => {
    stubWidth(true)
    const { container } = renderHero()
    const lead = eyebrow('in 2026 euros')
    const help = screen.getByText(/^At a purchase year, return and contributions apply before the down payment/)
    const svg = container.querySelector('svg[role="img"]')!
    expect(lead.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('In 2026 euros.')).not.toBeInTheDocument()
    expect(help.closest('details')).not.toBeNull()
    expect(help.closest('details')!.querySelector('summary')!.textContent).toBe('How to read this chart')
    expect(svg.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(help.textContent).toMatch(/how much the return matters, not how likely an outcome is\.$/)
  })

  it('starts the hint of a chart that is not the hero with it as well', () => {
    stubWidth(false)
    renderHero({ variant: 'default' })
    expect(screen.getByText(/^In 2026 euros\. Compare saved scenarios/)).toBeInTheDocument()
  })
})

describe('NetWorthChart: picking a milestone', () => {
  // The lines are off until switched on; everything here is about them, so they start on.
  beforeEach(() => localStorage.setItem(SHOW_MILESTONES_KEY, 'on'))
  afterEach(() => localStorage.clear())
  const draft = { ...defaultDraft, horizonYears: 30, planStartDate: '2026-01-01' }
  const hero = (nominalMode = false) => (
    <NetWorthChart milestones={milestones} scenarios={[]} draft={draft} variant="hero" nominalMode={nominalMode} />
  )
  const chips = () => within(screen.getByRole('group', { name: 'Milestones' })).getAllByRole('button')
  const svgText = (container: HTMLElement) =>
    [...container.querySelectorAll('svg text')].map((t) => t.textContent ?? '')

  it('has no labels on the chart until a milestone is picked, and the note says what the lines are', () => {
    const { container } = render(hero())
    expect(chips().length).toBe(milestones.length)
    expect(chips().every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(svgText(container).some((t) => /on account/.test(t))).toBe(false)
    expect(container.querySelector(`.${chartStyles.refLineOn}`)).toBeNull()
    expect(container.querySelector(`.${chartStyles.refLineDim}`)).toBeNull()
    expect(screen.getByText(/Grey dotted lines are your milestones/)).toBeInTheDocument()
  })

  it('draws the picked one bright and the rest faded, labels its right end, dots where the path reaches it, and lists when', () => {
    const { container } = render(hero())
    const chip = chips()[2]!
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelectorAll(`.${chartStyles.refLineOn}`)).toHaveLength(1)
    expect(container.querySelectorAll(`.${chartStyles.refLineDim}`).length).toBeGreaterThan(0)
    const text = svgText(container)
    expect(text.some((t) => /on account$/.test(t))).toBe(true)
    expect(text.some((t) => /^= .* in 2026 euros$/.test(t))).toBe(true)
    expect(container.querySelectorAll(`.${chartStyles.annotationDot}`)).toHaveLength(1)
    const list = screen.getByRole('list', { name: /When each path reaches/ })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(list.textContent).toMatch(/[A-Z][a-z]{2}\.? \d{4}, in /)
  })

  it('clears the pick when the chip is pressed again', () => {
    const { container } = render(hero())
    fireEvent.click(chips()[2]!)
    fireEvent.click(chips()[2]!)
    expect(container.querySelector(`.${chartStyles.refLineOn}`)).toBeNull()
    expect(screen.queryByRole('list', { name: /When each path reaches/ })).not.toBeInTheDocument()
  })

  it('writes the month of a row in English even when the money format is Spanish, and keeps the figures in the money format', () => {
    render(
      <MoneyFormatContext.Provider value={resolveMoneyFormat('EUR', 'es-ES')}>{hero()}</MoneyFormatContext.Provider>,
    )
    fireEvent.click(chips()[2]!)
    const row = within(screen.getByRole('list', { name: /When each path reaches/ })).getAllByRole('listitem')[0]!
    expect(row.textContent).toMatch(/[A-Z][a-z]{2} \d{4}, in /)
    expect(row.textContent).not.toMatch(/\b(ene|abr|ago|dic|sept?)\b/i)
    expect(chips()[2]!.textContent).toMatch(/€/)
  })

  it('moves one at a time: picking another takes the first away', () => {
    const { container } = render(hero())
    fireEvent.click(chips()[1]!)
    fireEvent.click(chips()[3]!)
    expect(chips()[1]).toHaveAttribute('aria-pressed', 'false')
    expect(chips()[3]).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelectorAll(`.${chartStyles.refLineOn}`)).toHaveLength(1)
  })

  it('in Nominal says only the amount, since the line is level at it, and the note says so', () => {
    const { container } = render(hero(true))
    expect(screen.getByText(/so they stay level here/)).toBeInTheDocument()
    fireEvent.click(chips()[2]!)
    const text = svgText(container)
    expect(text.some((t) => /on account$/.test(t))).toBe(true)
    expect(text.some((t) => /^= /.test(t))).toBe(false)
    expect(container.querySelectorAll(`.${chartStyles.refLineOn}`)).toHaveLength(1)
  })

  it('lists a saved scenario beside the one being edited, each dated from its own plan start', () => {
    const saved = makeScenario({ id: 7, name: 'Saved plan', planStartDate: '2024-01-01' })
    render(<NetWorthChart milestones={milestones} scenarios={[saved]} draft={draft} variant="hero" activeId={null} />)
    fireEvent.click(chips()[2]!)
    const list = screen.getByRole('list', { name: /When each path reaches/ })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(list.textContent).toContain('Saved plan')
  })

  describe('the Milestones switch', () => {
    const milestoneSwitch = () => screen.getByRole('switch', { name: 'Milestones' })
    const dotted = (container: HTMLElement) => container.querySelectorAll(`.${chartStyles.refLine}`).length
    const milestoneChips = () => screen.queryAllByRole('button', { name: /€$/ })

    it('is off on a device that never switched it, with no milestone lines, chips or note, and the FI target drawn', () => {
      localStorage.clear()
      const { container } = render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
      expect(milestoneSwitch()).toBeVisible()
      expect(milestoneChips()).toHaveLength(0)
      expect(screen.queryByText(/Grey dotted lines are your milestones/)).not.toBeInTheDocument()
      fireEvent.click(milestoneSwitch())
      expect(dotted(container)).toBeGreaterThanOrEqual(milestones.length)
      const withLines = dotted(container)
      fireEvent.click(milestoneSwitch())
      // What is left is the FI target, which is not a milestone and stays.
      expect(dotted(container)).toBe(withLines - milestones.length)
    })

    it('stays off on a device where it was switched off before it was off by default', () => {
      localStorage.setItem(SHOW_MILESTONES_KEY, 'off')
      render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
    })

    it('draws the lines, the note and a chip for each milestone once switched on', () => {
      const { container } = render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'true')
      expect(dotted(container)).toBeGreaterThan(milestones.length - 1)
      expect(chips()).toHaveLength(milestones.length)
      expect(screen.getByText(/Grey dotted lines are your milestones/)).toBeInTheDocument()
    })

    it('takes the milestone lines, the chips and the note off the chart when turned off, and keeps the FI target', () => {
      const { container } = render(hero())
      const before = dotted(container)
      fireEvent.click(milestoneSwitch())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
      expect(dotted(container)).toBe(before - milestones.length)
      expect(milestoneChips()).toHaveLength(0)
      expect(screen.queryByText(/Grey dotted lines are your milestones/)).not.toBeInTheDocument()
    })

    it('takes a picked milestone with it, and brings the lines back unpicked', () => {
      const { container } = render(hero())
      fireEvent.click(chips()[2]!)
      fireEvent.click(milestoneSwitch())
      expect(container.querySelector(`.${chartStyles.refLineOn}`)).toBeNull()
      expect(screen.queryByRole('list', { name: /When each path reaches/ })).not.toBeInTheDocument()
      fireEvent.click(milestoneSwitch())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'true')
      expect(chips().every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true)
      expect(container.querySelector(`.${chartStyles.refLineOn}`)).toBeNull()
    })

    it('remembers the choice on the device, either way', () => {
      localStorage.clear()
      const first = render(hero())
      fireEvent.click(milestoneSwitch())
      expect(localStorage.getItem(SHOW_MILESTONES_KEY)).toBe('on')
      first.unmount()
      const second = render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(milestoneSwitch())
      expect(localStorage.getItem(SHOW_MILESTONES_KEY)).toBeNull()
      second.unmount()
      render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
    })

    it('still works when the browser will not store it, starting off', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked')
      })
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('blocked')
      })
      render(hero())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(milestoneSwitch())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(milestoneSwitch())
      expect(milestoneSwitch()).toHaveAttribute('aria-checked', 'false')
    })

    it('is offered only on a hero chart', () => {
      render(<NetWorthChart milestones={milestones} scenarios={[]} draft={draft} />)
      expect(screen.queryByRole('switch', { name: 'Milestones' })).not.toBeInTheDocument()
    })
  })

  it('is a hero chart’s alone', () => {
    render(<NetWorthChart milestones={milestones} scenarios={[]} draft={draft} />)
    expect(screen.queryByRole('group', { name: 'Milestones' })).not.toBeInTheDocument()
  })
})

describe('NetWorthChart: the hero title says what the chart draws', () => {
  const format = resolveMoneyFormat('EUR', 'es-ES')
  const titleOf = () => screen.getByRole('heading', { level: 3 }).textContent ?? ''
  /** The figure the chip of the line being edited rests on, which is what the line reaches where the chart ends. */
  const chipFigure = (store: ReturnType<typeof createHeroLegendStore>) => {
    const item = store.get().find((i) => i.scenarioId === undefined && !i.dotted)
    return formatMoneyShort(item!.valueCents!, format)
  }

  // Every parameter that moves the figure: inflation (none, negative, high), the money it is drawn in, the horizon,
  // a balance large or small against the contributions, a purchase that takes most of it, and a plan with nothing.
  const plans = [
    { name: 'big balance, low inflation', inflation: 0.02, nominal: false, over: {} },
    { name: 'no inflation, nominal', inflation: 0, nominal: true, over: { horizonYears: 12 } },
    { name: 'negative inflation, nominal', inflation: -0.01, nominal: true, over: { horizonYears: 7 } },
    { name: 'high inflation', inflation: 0.08, nominal: false, over: { horizonYears: 1 } },
    {
      name: 'contributions dwarf the balance',
      inflation: 0.03,
      nominal: true,
      over: { startInvestedCents: 1_000, monthlyContributionCents: 900_000, horizonYears: 40 },
    },
    {
      name: 'a purchase that takes most of it',
      inflation: 0.02,
      nominal: false,
      over: { startInvestedCents: 200_000_000, monthlyContributionCents: 0, housePurchaseYear: 1, horizonYears: 1 },
    },
  ] as const

  it.each(plans)('names the chip\u2019s figure for the line being edited: $name', ({ inflation, nominal, over }) => {
    const plan = makeScenario({ id: 4, name: 'Path A: Invest only', planStartDate: '2026-06-01', ...over })
    const store = createHeroLegendStore()
    render(
      <MoneyFormatContext.Provider value={format}>
        <AssumedInflationContext.Provider value={inflation}>
          <NetWorthChart
            milestones={[]}
            scenarios={[plan]}
            draft={plan}
            activeId={plan.id}
            variant="hero"
            nominalMode={nominal}
            legendStore={store}
          />
        </AssumedInflationContext.Provider>
      </MoneyFormatContext.Provider>,
    )
    const figure = chipFigure(store)
    expect(titleOf()).toContain(` ${figure} invested `)
    expect(titleOf()).toMatch(new RegExp(` in ${plan.horizonYears} years?$`))
    // In the plan's own money the figure is what the engine says the plan has invested at its end.
    if (!nominal) {
      const end = projectNetWorth(scenarioToParams(plan, inflation)).at(-1)!
      expect(figure).toBe(formatMoneyShort(end.investedCents, format))
    }
  })

  it('reads the year the chips rest on where scenarios start on different days, and says it as a calendar year', () => {
    const plan = makeScenario({ id: 4, name: 'Later', planStartDate: '2026-07-01', horizonYears: 30 })
    const earlier = makeScenario({ id: 5, name: 'Earlier', planStartDate: '2025-03-01', horizonYears: 32 })
    const store = createHeroLegendStore()
    render(
      <MoneyFormatContext.Provider value={format}>
        <NetWorthChart
          milestones={[]}
          scenarios={[plan, earlier]}
          draft={plan}
          activeId={plan.id}
          variant="hero"
          legendStore={store}
        />
      </MoneyFormatContext.Provider>,
    )
    expect(titleOf()).toContain(` ${chipFigure(store)} invested by `)
    const hint = screen.getByText(/The values in the chips above are for \d{4}/).textContent ?? ''
    expect(titleOf().slice(-4)).toBe(/for (\d{4})/.exec(hint)![1])
  })

  // Every reading the title and the chips can disagree on: alone or beside others, ending before or after them,
  // starting on one day or on different ones (where the chips rest on a calendar year), in each window the chart
  // offers and in both moneys.
  const open = (over: Parameters<typeof makeScenario>[0]) => makeScenario({ id: 4, name: 'Open', ...over })
  const other = (over: Parameters<typeof makeScenario>[0]) => makeScenario({ id: 5, name: 'Other', ...over })
  const sets = [
    { name: 'alone', plans: [open({ planStartDate: '2026-06-01', horizonYears: 30 })] },
    {
      name: 'beside a longer plan',
      plans: [open({ planStartDate: '2026-06-01', horizonYears: 12 }), other({ planStartDate: '2026-06-01' })],
    },
    {
      name: 'beside a shorter plan',
      plans: [
        open({ planStartDate: '2026-06-01', horizonYears: 25 }),
        other({ planStartDate: '2026-06-01', horizonYears: 8 }),
      ],
    },
    {
      name: 'starting later than another',
      plans: [
        open({ planStartDate: '2026-07-01', horizonYears: 30 }),
        other({ planStartDate: '2025-03-01', horizonYears: 32 }),
      ],
    },
    {
      name: 'ending before another starts',
      plans: [
        open({ planStartDate: '2025-01-01', horizonYears: 4 }),
        other({ planStartDate: '2031-01-01', horizonYears: 20 }),
      ],
    },
    {
      name: 'ending years before another on a calendar',
      plans: [
        open({ planStartDate: '2028-01-01', horizonYears: 10, monthlyContributionCents: 25_000 }),
        other({ planStartDate: '2025-01-01', horizonYears: 30 }),
      ],
    },
    // Five, ten and fifteen years later: some window ends before the plan starts, and one holds only its first year.
    ...[5, 10, 15].map((later) => ({
      name: `starting ${later} years later`,
      plans: [
        open({ planStartDate: `${2026 + later}-01-01`, horizonYears: 20 }),
        other({ planStartDate: '2026-01-01', horizonYears: 30 }),
      ],
    })),
  ]
  const cases = sets.flatMap((set) => [false, true].map((nominal) => ({ ...set, nominal })))

  it.each(cases)('says the figure its chip rests on: $name, nominal $nominal', ({ plans, nominal }) => {
    const plan = plans[0]!
    const store = createHeroLegendStore()
    const { container } = render(
      <MoneyFormatContext.Provider value={format}>
        <NetWorthChart
          milestones={[]}
          scenarios={plans}
          draft={plan}
          activeId={plan.id}
          variant="hero"
          nominalMode={nominal}
          legendStore={store}
        />
      </MoneyFormatContext.Provider>,
    )
    let read = 0
    for (const label of ['5Y', '10Y', '20Y', 'All']) {
      const radio = within(container).queryByRole('radio', { name: label })
      if (!radio) continue
      fireEvent.click(radio)
      const chip = store.get().find((i) => i.scenarioId === undefined && !i.dotted)!
      const title = titleOf()
      expect(title, label).toMatch(
        /^Open (reaches .+ invested (in \d+ years?|by \d{4})|starts with .+ invested( in \d{4})?)$/,
      )
      // Every plan here grows from its own start, so none ends lower: it starts where the year read is its first, and
      // reaches everywhere else, before it starts included (its own end).
      const year = /(\d{4})$/.exec(title)?.[1]
      const starts = year !== undefined && year === plan.planStartDate!.slice(0, 4) && !title.includes(' by ')
      expect(title, label).toMatch(starts ? / starts with / : / reaches /)
      if (chip.valueCents != null) {
        expect(title, label).toContain(` ${formatMoneyShort(chip.valueCents, format)} invested `)
        read += 1
      } else {
        // The chip shows no figure where the line has not reached the year the chips rest on (it starts later, or
        // ends first on one start day): the title says the line's own end instead, which no other chip claims.
        expect(title, label).toMatch(/ invested (in \d+ years?|by \d{4}|in \d{4})$/)
        expect(chip.outOfRun, label).toBe(true)
      }
    }
    expect(read).toBeGreaterThan(0)
  })

  it('names the open scenario as typed, and the draft as the unsaved draft', () => {
    const plan = makeScenario({ id: 4, name: 'Path A' })
    const { rerender } = render(
      <NetWorthChart
        milestones={[]}
        scenarios={[plan]}
        draft={{ ...plan, name: 'Path A, renamed' }}
        activeId={4}
        variant="hero"
      />,
    )
    expect(titleOf()).toMatch(/^Path A, renamed reaches /)
    rerender(
      <NetWorthChart milestones={[]} scenarios={[plan]} draft={{ ...plan, name: '  ' }} activeId={4} variant="hero" />,
    )
    expect(titleOf()).toMatch(/^Path A reaches /)
    rerender(<NetWorthChart milestones={[]} scenarios={[plan]} draft={plan} activeId={null} variant="hero" />)
    expect(titleOf()).toMatch(/^The unsaved draft reaches /)
    rerender(<NetWorthChart milestones={[]} scenarios={[]} draft={plan} activeId={null} variant="hero" />)
    expect(titleOf()).toMatch(/^The unsaved draft reaches /)
  })

  it('reads the window when it is shorter than the plan, and a plan with nothing in it as staying at nothing', () => {
    const plan = makeScenario({ id: 4, name: 'P' })
    const { container, rerender } = render(
      <NetWorthChart milestones={[]} scenarios={[plan]} draft={plan} activeId={4} variant="hero" />,
    )
    fireEvent.click(within(container).getByRole('radio', { name: '5Y' }))
    expect(titleOf()).toMatch(/ invested in 5 years$/)
    const empty = { ...plan, startInvestedCents: 0, monthlyContributionCents: 0 }
    rerender(<NetWorthChart milestones={[]} scenarios={[empty]} draft={empty} activeId={4} variant="hero" />)
    expect(titleOf()).toMatch(/^P stays at 0[,.]00 € invested for /)
  })

  it('keeps the small chart\u2019s title as it was', () => {
    render(<NetWorthChart milestones={[]} scenarios={[defaultDraft]} draft={defaultDraft} activeId={1} />)
    expect(screen.getByRole('heading', { name: 'Invested portfolio projection' })).toBeInTheDocument()
  })
})

describe('NetWorthChart: every line ends at or under the top gridline', () => {
  /** The plot's top, its gridlines, its axis labels and every point of every line drawn, in the chart's own pixels. */
  const read = (svg: Element) => ({
    plotTop: Number(svg.querySelector('clipPath rect')!.getAttribute('y')),
    grid: [...svg.querySelectorAll(`line.${chartStyles.gridLine}`)].map((l) => Number(l.getAttribute('y1'))),
    labels: [...svg.querySelectorAll(`text.${chartStyles.yLabel}`)].map((t) => Number(t.getAttribute('y'))),
    points: [...svg.querySelectorAll(':scope > path[fill="none"], g > path[fill="none"]')]
      .filter((p) => !p.closest('[clip-path]'))
      .flatMap((p) =>
        [...(p.getAttribute('d') ?? '').matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => Number(m[2])),
      ),
  })
  const check = (
    svg: Element,
    where: string,
  ) => {
    const { plotTop, grid, labels, points } = read(svg)
    const top = Math.min(...grid)
    expect(top, where).toBeCloseTo(plotTop, 0)
    expect(
      labels.some((y) => Math.abs(y - top) < 0.5),
      where,
    ).toBe(true)
    expect(points.length, where).toBeGreaterThan(0)
    for (const y of points) expect(y, where).toBeGreaterThanOrEqual(top - 0.5)
    // And close round it: no more than a third of the plot empty, nothing under it, and labels that say different
    // figures and stand clear of each other.
    const fit = axisFit(svg)
    expect(fit.empty, where).toBeLessThan(1 / 3)
    expect(fit.below, where).toBeLessThanOrEqual(0.5)
    expect(new Set(fit.labels).size, where).toBe(fit.labels.length)
    expect(fit.closest, where).toBeGreaterThanOrEqual(12)
  }

  const plan = makeScenario({ id: 4, name: 'Plan', planStartDate: '2026-01-01', horizonYears: 30 })
  const sets = [
    {
      name: 'one very high line',
      plans: [
        plan,
        makeScenario({ id: 5, name: 'High', planStartDate: '2026-01-01', startInvestedCents: 2_000_000_000 }),
      ],
    },
    {
      name: 'a line that goes below zero',
      plans: [
        plan,
        makeScenario({
          id: 5,
          name: 'House',
          planStartDate: '2026-01-01',
          startInvestedCents: 10_000_000,
          housePurchaseYear: 1,
        }),
      ],
    },
    // A cost in year 2 that takes the plan 1 cent, 1k €, 20k € (about 0,2% of the top), 1,8M € or 4M € under zero.
    ...[1, 100_000, 2_000_000, 180_000_000, 400_000_000].map((dip) => ({
      name: `a big cost in year 2 that goes ${dip} cents under zero`,
      plans: [plan, dippingPlan(dip, { id: 5 })],
    })),
    {
      name: 'a plan that ends early',
      plans: [plan, makeScenario({ id: 5, name: 'Short', planStartDate: '2026-01-01', horizonYears: 8 })],
    },
    {
      name: 'a plan that starts later',
      plans: [plan, makeScenario({ id: 5, name: 'Later', planStartDate: '2036-01-01', horizonYears: 20 })],
    },
  ]

  it.each(sets.flatMap((set) => [false, true].map((nominal) => ({ ...set, nominal }))))(
    'in every window: $name, nominal $nominal',
    ({ plans, nominal }) => {
      const { container } = render(
        <NetWorthChart
          milestones={[]}
          scenarios={plans}
          draft={plan}
          activeId={plan.id}
          variant="hero"
          nominalMode={nominal}
        />,
      )
      for (const label of ['5Y', '10Y', '20Y', 'All']) {
        const radio = within(container).queryByRole('radio', { name: label })
        if (radio) fireEvent.click(radio)
        check(container.querySelector('svg[role="img"]')!, label)
      }
    },
  )
})

describe('NetWorthChart: the title weighs the plan’s end against its own first figure', () => {
  const titleOf = () => screen.getByRole('heading', { level: 3 }).textContent ?? ''
  // A purchase in its second year takes most of a large balance, so the second year is far under the first and the end
  // is under the first but over the second: read against the wrong year, the title would say "reaches".
  const dipping = (over: Parameters<typeof makeScenario>[0]) =>
    makeScenario({
      id: 4,
      name: 'Dip',
      startInvestedCents: 300_000_000,
      monthlyContributionCents: 0,
      expectedRealReturn: 0.02,
      housePriceCents: 400_000_000,
      downPaymentFraction: 0.6,
      housePurchaseYear: 1,
      horizonYears: 10,
      ...over,
    })

  it.each([
    ['starting with the others', '2026-01-01'],
    ['starting years after another', '2031-01-01'],
  ])('says "ends at" for a plan that ends under its first figure, %s', (_case, planStartDate) => {
    const plan = dipping({ planStartDate })
    const other = makeScenario({ id: 5, name: 'Other', planStartDate: '2026-01-01', horizonYears: 30 })
    const points = projectNetWorth(scenarioToParams(plan, 0.02))
    // The case holds: the end is under the first year and over the second.
    expect(points.at(-1)!.investedCents).toBeLessThan(points[0]!.investedCents)
    expect(points.at(-1)!.investedCents).toBeGreaterThan(points[1]!.investedCents)
    render(
      <AssumedInflationContext.Provider value={0.02}>
        <NetWorthChart milestones={[]} scenarios={[plan, other]} draft={plan} activeId={plan.id} variant="hero" />
      </AssumedInflationContext.Provider>,
    )
    expect(titleOf()).toMatch(/^Dip ends at /)
  })
})
