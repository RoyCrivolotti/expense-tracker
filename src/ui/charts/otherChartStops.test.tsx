import { act, fireEvent, render, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeScenario } from '#src/testing/factories.ts'
import { defaultMilestones, type MonthlyFlow, type OverviewKpis } from '#src/engine/index.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import { CompositionChart } from '#src/ui/tabs/goals/charts/CompositionChart.tsx'
import { FireChart } from '#src/ui/tabs/goals/charts/FireChart.tsx'
import { NetWorthChart } from '#src/ui/tabs/goals/charts/NetWorthChart.tsx'
import { NetWorthMiniChart } from '#src/ui/tabs/goals/charts/NetWorthMiniChart.tsx'
import { RentVsOwnChart } from '#src/ui/tabs/goals/charts/RentVsOwnChart.tsx'
import { SavingsRateChart } from '#src/ui/tabs/goals/charts/SavingsRateChart.tsx'
import { SpreadChart } from '#src/ui/tabs/goals/charts/SpreadChart.tsx'
import { createHeroLegendStore } from '#src/ui/tabs/goals/charts/heroLegendStore.ts'
import { PHONE_MQ } from '#src/ui/tabs/goals/charts/sheetOrientation.ts'
import { TrendChart } from '#src/ui/analytics/overview/TrendChart.tsx'
import { buildTrendModel } from '#src/ui/analytics/overview/trendChartModel.ts'
import chartStyles from './charts.module.css'

/*
 * Where every chart other than the two check-in charts stops its tooltip, and what it shows there, in each of its
 * windows: by the keys, a finger dragged across, and a mouse hovering, which reaches a stop only so far either side. Recorded on the code before the check-in charts were given stops of their own, so a change that moves a
 * stop or changes a word on any of these fails here. The positions are jsdom's, at the charts' fallback width: they
 * say how many stops there are and how they are spaced, which is all a change to the stops could move.
 */

function draftOf(overrides: Parameters<typeof makeScenario>[0] = {}): NewGoalScenario {
  const { id, isActive, ...draft } = makeScenario(overrides)
  void id
  void isActive
  return draft
}

interface Stop {
  x: string | null
  tip: string | null
  /** For a drag, the first pixel the stop is shown from. */
  from?: number
}

/** The crosshair's x, which is where the stop is, or null when nothing is focused. */
const crosshairX = (svg: Element): string | null =>
  svg.querySelector(`line.${chartStyles.crosshair}`)?.getAttribute('x1') ?? null

const tooltipText = (): string | null => document.querySelector('[role="tooltip"]')?.textContent ?? null

/** Every stop of one chart, from Home to End with the arrow key, and what is shown at each. */
function walk(
  svg: Element,
  readout: () => string | null,
): Stop[] {
  const stops: Stop[] = []
  act(() => {
    fireEvent.keyDown(svg, { key: 'Home' })
  })
  let previous = ''
  for (let i = 0; i < 500; i++) {
    const stop = { x: crosshairX(svg), tip: tooltipText() ?? readout() }
    const key = JSON.stringify(stop)
    // The arrow key holds the last stop, so the same stop twice is the end.
    if (key === previous) break
    stops.push(stop)
    previous = key
    act(() => {
      fireEvent.keyDown(svg, { key: 'ArrowRight' })
    })
  }
  act(() => {
    fireEvent.keyDown(svg, { key: 'Escape' })
  })
  return stops
}

/**
 * Every place a finger dragged across the chart stops, one CSS pixel at a time. jsdom lays nothing out, so the svg is
 * given a screen matrix that maps the pointer straight onto its own units.
 */
function sweep(
  svg: SVGSVGElement,
  readout: () => string | null,
  pointerType: 'touch' | 'mouse' = 'touch',
): Stop[] {
  const width = Number(svg.getAttribute('viewBox')?.split(' ')[2] ?? 0)
  const identity = (p: { x: number; y: number }) => ({ x: p.x, y: p.y })
  const own = (
    key: string,
    value: unknown,
  ) => Object.defineProperty(svg, key, { configurable: true, value })
  own('viewBox', { baseVal: { x: 0, y: 0, width, height: 100 } })
  own('clientWidth', width)
  own('getScreenCTM', () => ({ inverse: () => ({}) }))
  own('createSVGPoint', () => {
    const pt = { x: 0, y: 0, matrixTransform: () => identity(pt) }
    return pt
  })
  own('setPointerCapture', () => {})
  // Well inside a wide screen, so no part of it is in the strip a phone keeps for its own gestures.
  own('getBoundingClientRect', () => ({ left: 100, right: 100 + width, top: 0, bottom: 100, width, height: 100 }))
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 10_000 })
  // A finger tells of itself twice, as a browser does: a chart the page scrolls from listens to its touches.
  const touches = (x: number) => ({ changedTouches: [{ identifier: 1, clientX: x, clientY: 10 }], touches: [{}] })
  const stops: Stop[] = []
  let previous = ''
  // A finger is down from the first pixel; a mouse only hovers, and reaches a stop only so far either side of it.
  if (pointerType === 'touch')
    act(() => {
      fireEvent.pointerDown(svg, { clientX: 0, clientY: 10, pointerType, pointerId: 1 })
      fireEvent.touchStart(svg, touches(50))
    })
  for (let x = 0; x <= width; x++) {
    act(() => {
      fireEvent.pointerMove(svg, { clientX: x, clientY: 10, pointerType, pointerId: 1 })
      if (pointerType === 'touch') fireEvent.touchMove(svg, touches(x))
    })
    const stop = { x: crosshairX(svg), tip: tooltipText() ?? readout() }
    const key = JSON.stringify(stop)
    if (key !== previous) stops.push({ ...stop, from: x })
    previous = key
  }
  act(() => {
    fireEvent.pointerUp(svg, { pointerType, pointerId: 1 })
    fireEvent.touchEnd(svg, touches(width))
    fireEvent.keyDown(svg, { key: 'Escape' })
  })
  return stops
}

/** The charts that take focus with the keys, and every chart a finger can drag across. */
const steppable = (root: HTMLElement) => [...root.querySelectorAll('svg[role="img"][tabindex="0"]')]
const charts = (root: ParentNode) => [...root.querySelectorAll('svg[role="img"]')] as SVGSVGElement[]

/** Each window button of the chart, by its label; one unnamed window for a chart without any. */
function windows(root: HTMLElement): { label: string; pick: () => void }[] {
  const buttons = [...root.querySelectorAll('[role="radiogroup"] [role="radio"]')] as HTMLElement[]
  if (buttons.length === 0) return [{ label: 'only', pick: () => {} }]
  return buttons.map((b) => ({
    label: `${b.closest('[role="radiogroup"]')?.getAttribute('aria-label') ?? ''}: ${b.textContent ?? ''}`,
    pick: () => {
      act(() => {
        fireEvent.click(b)
      })
    },
  }))
}

/** Every chart in `ui`, in every window, walked stop by stop. */
function record(
  ui: ReactElement,
  readout: (root: HTMLElement) => string | null = () => null,
) {
  const { container, unmount } = render(ui)
  const out: Record<string, { keys: Stop[][]; drag: Stop[][]; hover: Stop[][] }> = {}
  for (const w of windows(container)) {
    w.pick()
    out[w.label] = {
      keys: steppable(container).map((svg) => walk(svg, () => readout(container))),
      drag: charts(container).map((svg) => sweep(svg, () => readout(container))),
      hover: charts(container).map((svg) => sweep(svg, () => readout(container), 'mouse')),
    }
  }
  unmount()
  return out
}

const milestones = defaultMilestones()
const planDraft = () => draftOf({ planStartDate: '2024-03-01', housePurchaseYear: 6, horizonYears: 30 })

const flow = (
  month: string,
  investedCents: number,
  netSavingCents: number,
): MonthlyFlow => ({ month, investedCents, netSavingCents })

function trendSeries(): OverviewKpis['series'] {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `2026-${String(i + 1).padStart(2, '0')}`
    const spendCents = 150_000 + i * 7_300
    const incomeCents = 300_000 + (i % 3) * 20_000
    return {
      month,
      totals: { incomeCents, spendCents, savedCents: incomeCents - spendCents, investedCents: 0, rate: null },
    }
  })
}

describe('the stops of every chart other than the two check-in charts', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-13T12:00:00'))
  })
  afterAll(() => {
    vi.useRealTimers()
  })
  // The plan chart is drawn with its milestone lines on, as the record has always shown it.
  beforeEach(() => localStorage.setItem('exp-goals-show-milestones', 'on'))
  afterEach(() => {
    installFakeMatchMedia()
    localStorage.clear()
  })

  it('Analytics, the spending and income trend', () => {
    const model = buildTrendModel(trendSeries(), new Map([['2026-03', 40_000]]))
    expect(
      record(
        <TrendChart model={model} selectedMonth="2026-12" openMonth="2027-01" onSelectMonth={() => {}} />,
        (root) => root.textContent,
      ),
    ).toMatchSnapshot()
  })

  const narrow = (query: string) => query.includes('max-width')
  // One test a width: each records every window of the chart three ways, and all in one went past the time a test has.
  it.each([
    ['wide', () => false],
    ['narrow, not a phone', (query: string) => narrow(query) && query !== PHONE_MQ],
    ['phone', narrow],
  ])('Goals, net worth (the plan chart), in each window, %s', (_, matching) => {
    installFakeIntersectionObserver()
    installFakeMatchMedia(matching)
    const draft = planDraft()
    const other = makeScenario({ id: 2, name: 'Path B', sortOrder: 1, monthlyContributionCents: 60_000 })
    const store = createHeroLegendStore()
    const chart = (
      <NetWorthChart
        milestones={milestones}
        scenarios={[makeScenario({ ...draft, id: 1 }), other]}
        draft={draft}
        activeId={1}
        variant="hero"
        legendStore={store}
      />
    )
    // The hero card's tooltip is hidden: what a stop shows is in the chips above it and the lines under it.
    const heroReadout = (root: HTMLElement) => `${JSON.stringify(store.get())} ${root.textContent ?? ''}`
    expect(record(chart, heroReadout)).toMatchSnapshot()
  })

  it('Goals, net worth (the plan chart), in each window, card', () => {
    installFakeIntersectionObserver()
    installFakeMatchMedia(narrow)
    expect(record(<NetWorthChart milestones={milestones} scenarios={[]} draft={planDraft()} />)).toMatchSnapshot()
  })

  it('Goals, the net worth chart opened full screen', () => {
    installFakeIntersectionObserver()
    installFakeMatchMedia((query) => query === PHONE_MQ)
    const draft = draftOf({ planStartDate: '2024-03-01', horizonYears: 20 })
    const { container, unmount } = render(
      <NetWorthChart
        milestones={milestones}
        scenarios={[]}
        draft={draft}
        variant="hero"
        legendStore={createHeroLegendStore()}
      />,
    )
    act(() => {
      fireEvent.click(within(container).getByRole('button', { name: 'Open the chart full screen' }))
    })
    const sheet = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(sheet).not.toBeNull()
    const readout = () => sheet!.textContent
    expect({
      keys: steppable(sheet!).map((svg) => walk(svg, readout)),
      drag: charts(sheet!).map((svg) => sweep(svg, readout)),
      hover: charts(sheet!).map((svg) => sweep(svg, readout, 'mouse')),
    }).toMatchSnapshot()
    unmount()
  })

  it('Goals, the pinned mini chart, whose tooltip is hidden', () => {
    expect(
      record(<NetWorthMiniChart draft={draftOf({ horizonYears: 12 })} />, (root) => root.textContent),
    ).toMatchSnapshot()
  })

  it('Goals, composition', () => {
    const draft = draftOf({ housePurchaseYear: 4, rentMonthlyCents: 100_000, annualSpendCents: 2_400_000 })
    expect(record(<CompositionChart draft={draft} />)).toMatchSnapshot()
  })

  it('Goals, FIRE', () => {
    const draft = draftOf({ startInvestedCents: 50_000_000, annualSpendCents: 2_400_000, horizonYears: 15 })
    expect(record(<FireChart draft={draft} />)).toMatchSnapshot()
  })

  it('Goals, rent vs own', () => {
    const draft = draftOf({ housePriceCents: 400_000_000, rentMonthlyCents: 120_000, horizonYears: 25 })
    expect(record(<RentVsOwnChart draft={draft} />)).toMatchSnapshot()
  })

  it('Goals, the spread of outcomes', () => {
    const draft = draftOf({ horizonYears: 20 })
    expect(record(<SpreadChart draft={draft} milestones={milestones} runs={200} />)).toMatchSnapshot()
  })

  it('Goals, savings rate', () => {
    const months = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 10 + i, 1))
      const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
      return flow(month, 30_000 + i * 1_000, 200_000 + (i % 4) * 15_000)
    })
    const draft = draftOf({ planStartDate: '2026-01-01', monthlyContributionCents: 50_000 })
    expect(record(<SavingsRateChart draft={draft} monthly={months} />)).toMatchSnapshot()
  })
})
