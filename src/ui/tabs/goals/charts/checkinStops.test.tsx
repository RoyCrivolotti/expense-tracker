import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeScenario } from '#src/testing/factories.ts'
import {
  DEFAULT_INFLATION_RATE,
  planLineOf,
  planValueAt,
  projectNetWorth,
  scenarioToParams,
  yearOffsetFromDate,
} from '#src/engine/index.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import type { WealthAccount, WealthCheckin } from '#src/types.ts'
import chartStyles from '#src/ui/charts/charts.module.css'
import { formatMoneyShort } from '../chartTheme'
import { CheckinHistoryChart } from './CheckinHistoryChart'
import { NetWorthHistoryChart } from './NetWorthHistoryChart'
import { planStops, type CheckinReading } from './checkinChartUtils'
import { stepMonthsFor, windowSeries } from './checkinWindow'

/*
 * The two check-in charts stop their tooltip on every check-in, on its own day: the crosshair stands on the dot, the
 * title is the day, and the plan chart gives the plan's value for that day beside it. Invented data. The clock is
 * fixed, so nothing here depends on the day the tests run.
 */

const accounts: WealthAccount[] = [
  { id: 1, name: 'Broker', kind: 'investment', sortOrder: 0, archived: false },
  { id: 2, name: 'Savings', kind: 'cash', sortOrder: 1, archived: false },
]

const checkin = (
  id: number,
  date: string,
  broker: number,
  savings = 10_000_00,
): WealthCheckin => ({
  id,
  checkinDate: date,
  createdAt: `${date}T21:00:00.000Z`,
  entries: [
    { accountId: 1, valueCents: broker },
    { accountId: 2, valueCents: savings },
  ],
})

const eur = (cents: number) => formatMoneyShort(cents, EU_MONEY_FORMAT)
const svg = () => screen.getByRole('img')
const crosshair = () => svg().querySelector(`line.${chartStyles.crosshair}`)?.getAttribute('x1') ?? null
const tip = () => screen.queryByRole('tooltip')?.textContent ?? null
const key = (k: string) =>
  act(() => {
    const el = screen.queryByRole('img')
    if (el) fireEvent.keyDown(el, { key: k })
  })

/** Every stop from Home to End: its crosshair and its tooltip. */
function stepAll(): { x: string | null; tip: string | null }[] {
  key('Home')
  const seen: { x: string | null; tip: string | null }[] = []
  for (let i = 0; i < 400; i++) {
    const stop = { x: crosshair(), tip: tip() }
    if (i > 0 && JSON.stringify(stop) === JSON.stringify(seen[seen.length - 1])) break
    seen.push(stop)
    key('ArrowRight')
  }
  return seen
}

/** The x of each check-in's dot, in order along the axis: every line has its dot at the same x. */
const dots = () => [
  ...new Set([...svg().querySelectorAll(`circle.${chartStyles.scatterDot}`)].map((c) => c.getAttribute('cx'))),
]

/** jsdom lays nothing out: the svg is given a screen matrix that puts the pointer straight onto its own units. */
function pointerOnto(el: Element) {
  const width = Number(el.getAttribute('viewBox')?.split(' ')[2] ?? 0)
  const own = (
    k: string,
    value: unknown,
  ) => Object.defineProperty(el, k, { configurable: true, value })
  own('viewBox', { baseVal: { x: 0, y: 0, width, height: 100 } })
  own('clientWidth', width)
  own('getScreenCTM', () => ({ inverse: () => ({}) }))
  own('createSVGPoint', () => {
    const pt = { x: 0, y: 0, matrixTransform: () => ({ x: pt.x, y: pt.y }) }
    return pt
  })
  own('setPointerCapture', () => {})
  return width
}

/** The titles a finger dragged from edge to edge stops on, one pixel at a time. */
function drag(pointerType: 'touch' | 'mouse'): string[] {
  const el = svg()
  const width = pointerOnto(el)
  const titles: string[] = []
  const down = pointerType === 'touch'
  if (down) act(() => void fireEvent.pointerDown(el, { clientX: 0, clientY: 10, pointerType, pointerId: 1 }))
  for (let x = 0; x <= width; x++) {
    act(() => void fireEvent.pointerMove(el, { clientX: x, clientY: 10, pointerType, pointerId: 1 }))
    const t = screen.queryByRole('tooltip')?.querySelector('[class*="title"], b, strong')?.textContent ?? tip()
    if (t !== null && titles[titles.length - 1] !== t) titles.push(t)
  }
  if (down) act(() => void fireEvent.pointerUp(el, { pointerType, pointerId: 1 }))
  return titles
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 13, 12, 0))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('Net worth over time', () => {
  afterEach(() => {
    key('Escape')
  })

  it('draws nothing for no check-in and asks for a second after one, as before', () => {
    const { container, rerender } = render(<NetWorthHistoryChart checkins={[]} accounts={accounts} />)
    expect(container.firstChild).toBeNull()
    rerender(<NetWorthHistoryChart checkins={[checkin(1, '2026-12-05', 100_000_00)]} accounts={accounts} />)
    expect(screen.getByText('Log a second check-in to see how it has moved.')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('stops on both check-ins of one month, each on its dot and titled with its day', () => {
    const checkins = [
      checkin(1, '2026-10-05', 100_000_00),
      checkin(2, '2026-11-05', 102_000_00),
      checkin(3, '2026-12-02', 104_000_00),
      checkin(4, '2026-12-10', 103_000_00),
    ]
    render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    const stops = stepAll()
    expect(stops.map((s) => s.tip)).toEqual([
      `5 Oct 2026Net worth${eur(110_000_00)}Invested${eur(100_000_00)}`,
      `5 Nov 2026Net worth${eur(112_000_00)}Invested${eur(102_000_00)}`,
      `2 Dec 2026Net worth${eur(114_000_00)}Invested${eur(104_000_00)}`,
      `10 Dec 2026Net worth${eur(113_000_00)}Invested${eur(103_000_00)}`,
    ])
    // The crosshair stands on each dot.
    expect(stops.map((s) => s.x)).toEqual(dots())
  })

  it('reaches both check-ins of one day with the keys', () => {
    const checkins = [
      checkin(1, '2026-11-05', 100_000_00),
      checkin(2, '2026-12-05', 104_000_00),
      checkin(3, '2026-12-05', 105_000_00),
    ]
    render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    const tips = stepAll().map((s) => s.tip)
    expect(tips).toHaveLength(3)
    expect(tips[1]).toContain(eur(114_000_00))
    expect(tips[2]).toContain(eur(115_000_00))
  })

  it('stops only on the check-ins in the window, when its edge falls between two', () => {
    // 3M reaches back to 13 Sep: 10 Sep is outside, 16 Sep inside.
    const checkins = [
      checkin(1, '2026-06-01', 90_000_00),
      checkin(2, '2026-09-10', 95_000_00),
      checkin(3, '2026-09-16', 96_000_00),
      checkin(4, '2026-12-01', 100_000_00),
    ]
    render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    fireEvent.click(screen.getByRole('radio', { name: '3M' }))
    expect(stepAll().map((s) => s.tip?.match(/^\d+ \w+ \d{4}/)?.[0])).toEqual(['16 Sep 2026', '1 Dec 2026'])
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    expect(stepAll()).toHaveLength(4)
  })

  // One test for each way to read it: all three in one took most of the time a test has on a slow runner.
  describe('stops on all 84 monthly check-ins of seven years', () => {
    beforeEach(() => {
      const checkins = Array.from({ length: 84 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 11 - 83 + i, 5))
        return checkin(i + 1, d.toISOString().slice(0, 10), 50_000_00 + i * 1_000_00)
      })
      render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
      fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    })

    it('by keys', () => {
      const stops = stepAll()
      expect(stops).toHaveLength(84)
      expect(new Set(stops.map((s) => s.x)).size).toBe(84)
      expect(stops[0]?.tip).toMatch(/^5 Jan 2020/)
      expect(stops[83]?.tip).toMatch(/^5 Dec 2026/)
    })

    it.each(['touch', 'mouse'] as const)('by %s', (pointer) => {
      expect(drag(pointer)).toHaveLength(84)
    })
  })

  it('shows the nearest check-in wherever a mouse hovers, however far apart they are', () => {
    render(
      <NetWorthHistoryChart
        checkins={[checkin(1, '2026-06-20', 100_000_00), checkin(2, '2026-12-10', 101_000_00)]}
        accounts={accounts}
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    const el = svg()
    const width = pointerOnto(el)
    const shown: (string | null)[] = []
    for (let x = 0; x <= width; x++) {
      act(() => void fireEvent.pointerMove(el, { clientX: x, clientY: 10, pointerType: 'mouse', pointerId: 1 }))
      shown.push(tip()?.match(/^\d+ \w+ \d{4}/)?.[0] ?? null)
    }
    expect(shown.filter((t) => t === null)).toHaveLength(0)
    expect([...new Set(shown)]).toEqual(['20 Jun 2026', '10 Dec 2026'])
  })

  it('names the day as the person logged it, late in the evening where UTC is already the next day', () => {
    const zone = process.env.TZ
    process.env.TZ = 'America/Los_Angeles'
    // 23:30 on 5 Dec there is 07:30 on 6 Dec in UTC.
    vi.setSystemTime(new Date('2026-12-06T07:30:00Z'))
    try {
      render(
        <NetWorthHistoryChart
          checkins={[checkin(1, '2026-11-05', 100_000_00), checkin(2, '2026-12-05', 101_000_00)]}
          accounts={accounts}
        />,
      )
      const stops = stepAll()
      expect(stops.map((s) => s.tip?.match(/^\d+ \w+ \d{4}/)?.[0])).toEqual(['5 Nov 2026', '5 Dec 2026'])
      // Logged today, so on the axis' last place: today's.
      expect(stops[1]?.x).toBe(dots()[1])
      expect(svg().querySelectorAll('text')[svg().querySelectorAll('text').length - 1]?.textContent).toBe("Dec '26")
    } finally {
      process.env.TZ = zone
      vi.setSystemTime(new Date(2026, 11, 13, 12, 0))
    }
  })
})

describe('Plan vs actual', () => {
  const plan = makeScenario({ planStartDate: '2025-12-01', horizonYears: 10, housePurchaseYear: null })
  const line = planLineOf(projectNetWorth(scenarioToParams(plan, DEFAULT_INFLATION_RATE)))

  it('stops on every step of the plan as before when there is no check-in', () => {
    render(<CheckinHistoryChart checkins={[]} accounts={accounts} plan={plan} />)
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    const tips = stepAll().map((s) => s.tip)
    // 1Y: thirteen months, Dec to Dec.
    expect(tips).toHaveLength(13)
    expect(tips[0]).toBe(`Dec '25Plan${eur(planValueAt(line, 0)!)}`)
    expect(tips[12]).toBe(`Dec '26Plan${eur(planValueAt(line, 1)!)}`)
  })

  it('stops on a check-in between two steps, with the plan for that day from the line the chart draws', () => {
    render(<CheckinHistoryChart checkins={[checkin(1, '2026-06-17', 120_000_00)]} accounts={accounts} plan={plan} />)
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    const stops = stepAll()
    // Thirteen steps and the check-in, between Jun and Jul.
    expect(stops).toHaveLength(14)
    const reading = stops[7]!
    const offset = yearOffsetFromDate('2025-12-01', '2026-06-17')!
    const onDay = planValueAt(line, offset)!
    expect(reading.tip).toMatch(/^17 Jun 2026Plan/)
    expect(reading.tip).toContain(`Plan${eur(onDay)}`)
    expect(reading.tip).toMatch(/Actual/)
    // Between the plan on its two steps, not either of them.
    expect(onDay).toBeGreaterThan(planValueAt(line, 6 / 12)!)
    expect(onDay).toBeLessThan(planValueAt(line, 7 / 12)!)
    // The crosshair stands on the check-in's dot, and the plan's dot is on the drawn line there.
    expect(reading.x).toBe(dots()[0])
    key('Home')
    for (let i = 0; i < 7; i++) key('ArrowRight')
    const focusDots = [...svg().querySelectorAll('circle[r="3.5"]')].map((c) => c.getAttribute('cx'))
    expect(focusDots).toEqual([reading.x])
  })

  it('leaves no tooltip open when the window changes, so none can name a stop the new window lacks', () => {
    render(<CheckinHistoryChart checkins={[]} accounts={accounts} plan={plan} />)
    fireEvent.click(screen.getByRole('radio', { name: '2Y' }))
    key('End')
    expect(tip()).toMatch(/^Dec '27Plan/)
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    expect(tip()).toBeNull()
  })

  it('gives the plan before and after a step that lands on a check-in’s day, as a step does', () => {
    const housed = makeScenario({ planStartDate: '2025-12-01', horizonYears: 10, housePurchaseYear: 1 })
    const housedLine = planLineOf(projectNetWorth(scenarioToParams(housed, DEFAULT_INFLATION_RATE)))
    render(<CheckinHistoryChart checkins={[checkin(1, '2026-12-01', 30_000_00)]} accounts={accounts} plan={housed} />)
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    const stops = stepAll()
    // The check-in is on the anniversary, so it takes the step's place: thirteen stops.
    expect(stops).toHaveLength(13)
    expect(stops[12]?.tip).toMatch(/^1 Dec 2026Plan, the day before/)
    expect(stops[12]?.tip).toContain(`Plan, that day${eur(planValueAt(housedLine, 1)!)}`)
  })

  it('reaches two check-ins in one month and one on the same day', () => {
    const checkins = [
      checkin(1, '2026-03-04', 110_000_00),
      checkin(2, '2026-03-20', 111_000_00),
      checkin(3, '2026-03-20', 112_000_00),
    ]
    render(<CheckinHistoryChart checkins={checkins} accounts={accounts} plan={plan} />)
    const titles = stepAll().map((s) => s.tip?.match(/^(\d+ \w+ \d{4}|\w+ '\d\d)/)?.[0])
    expect(titles.filter((t) => t?.includes('2026') && !t.includes("'"))).toEqual([
      '4 Mar 2026',
      '20 Mar 2026',
      '20 Mar 2026',
    ])
  })

  it('leaves out a check-in before the plan starts or past the window', () => {
    render(
      <CheckinHistoryChart
        checkins={[checkin(1, '2025-11-01', 1_00), checkin(2, '2027-03-01', 1_00)]}
        accounts={accounts}
        plan={plan}
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    expect(stepAll()).toHaveLength(13)
  })
})

describe('planStops', () => {
  const reading = (xIndex: number): CheckinReading => ({ xIndex, value: 1, label: 'x', offsetYears: xIndex / 12 })

  it('orders steps and check-ins along the axis, and a check-in on a step takes its place', () => {
    const stops = planStops(4, [reading(2.5), reading(1 + 1e-12), reading(2.5)])
    expect(stops.map((s) => (s.kind === 'step' ? s.index : `r${s.reading.xIndex}`))).toEqual([
      0,
      `r${1 + 1e-12}`,
      2,
      'r2.5',
      'r2.5',
      3,
    ])
  })

  it('uses the plan line the chart samples its steps from', () => {
    const series = windowSeries(
      projectNetWorth(scenarioToParams(makeScenario({ horizonYears: 3 }), 0)),
      '2025-12-01',
      2,
      stepMonthsFor(2),
    )
    expect(series.values).toHaveLength(25)
  })
})

describe('the one tooltip open on the page', () => {
  it('is the check-in chart’s while it shows one, and its window changing under it shows none', () => {
    const plan = makeScenario({ planStartDate: '2025-12-01', horizonYears: 10 })
    const checkins = [checkin(1, '2026-08-05', 100_000_00), checkin(2, '2026-12-05', 101_000_00)]
    render(
      <>
        <NetWorthHistoryChart checkins={checkins} accounts={accounts} />
        <CheckinHistoryChart checkins={checkins} accounts={accounts} plan={plan} />
      </>,
    )
    const [history, planChart] = screen.getAllByRole('img')
    act(() => void fireEvent.keyDown(history!, { key: 'End' }))
    expect(screen.getAllByRole('tooltip')).toHaveLength(1)
    expect(tip()).toMatch(/^5 Dec 2026Net worth/)
    act(() => void fireEvent.keyDown(planChart!, { key: 'End' }))
    expect(screen.getAllByRole('tooltip')).toHaveLength(1)
    expect(tip()).toMatch(/Plan/)
    // Back on the history chart's second check-in. 3M holds only one, so its second stop is gone, and so is the tooltip.
    act(() => void fireEvent.keyDown(history!, { key: 'End' }))
    expect(tip()).toMatch(/^5 Dec 2026Net worth/)
    act(() => void fireEvent.click(screen.getAllByRole('radio', { name: '3M' })[0]!))
    expect(screen.queryAllByRole('tooltip')).toHaveLength(0)
    act(() => void fireEvent.keyDown(history!, { key: 'Home' }))
    expect(tip()).toMatch(/^5 Dec 2026Net worth/)
  })
})
