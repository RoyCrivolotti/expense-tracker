import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import { planFromToday, startLater, suggestedStart, type PlanFromToday } from '#src/engine/index.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { SAMPLE_MILESTONES, samplePlan } from '#src/testing/samplePlan.ts'
import chartStyles from '#src/ui/charts/charts.module.css'
import legendStyles from '#src/ui/charts/LiveLegend.module.css'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { NARROW_MQ } from '../useGoalsNarrow'
import { NetWorthChart } from './NetWorthChart'

/**
 * The card a press on the plan chart shows on a phone says what the list under the chart says for that year: the same
 * rows in the same order with the same figures, hidden lines left out. Checked at every year of every window, in both
 * money views, for one, two and six scenarios, on a calendar (a plan that starts later, one that has ended) and where
 * every scenario starts on one day (a dash past a line's end). Every figure here is invented.
 */
const RATE = 0.02
const DOCK_MQ = '(max-width: 719px)'

const plan = samplePlan({ id: 1, name: 'Plan', sortOrder: 0, isActive: true })
const later: GoalScenario = (() => {
  const date = '2027-07-01'
  const start = suggestedStart(plan, null, date, RATE)!
  return {
    ...plan,
    ...startLater(plan, { date, investedCents: start.cents }, RATE)!.patch,
    id: 2,
    name: 'Plan, a year and a half later',
    sortOrder: 1,
    isActive: false,
    color: '#f59e0b',
    planStartDate: date,
  }
})()
const short = samplePlan({ id: 3, name: 'Twelve years', sortOrder: 2, isActive: false, horizonYears: 12 })
const underwater = samplePlan({
  id: 4,
  name: 'Big house early',
  sortOrder: 3,
  isActive: false,
  housePriceCents: 400_000_000,
  downPaymentFraction: 0.5,
  housePurchaseYear: 2,
})
const rich = samplePlan({ id: 5, name: 'Large start', sortOrder: 4, isActive: false, startInvestedCents: 900_000_000 })
const hidden = samplePlan({
  id: 6,
  name: 'Hidden one',
  sortOrder: 5,
  isActive: false,
  monthlyContributionCents: 300_000,
})
const sixth = samplePlan({
  id: 7,
  name: 'Saves more',
  sortOrder: 6,
  isActive: false,
  monthlyContributionCents: 250_000,
})

interface Case {
  name: string
  scenarios: GoalScenario[]
  hiddenIds?: ReadonlySet<number>
}

const CASES: Case[] = [
  { name: 'one scenario', scenarios: [plan] },
  { name: 'two, one start day, one shorter', scenarios: [plan, short] },
  {
    name: 'six drawn and one hidden, on a calendar',
    scenarios: [plan, later, short, underwater, rich, hidden, sixth],
    hiddenIds: new Set([hidden.id]),
  },
]

function Chart({ c, nominalMode, fromToday }: { c: Case; nominalMode: boolean; fromToday?: PlanFromToday | null }) {
  return (
    <AssumedInflationContext.Provider value={RATE}>
      <NetWorthChart
        milestones={SAMPLE_MILESTONES}
        scenarios={c.scenarios}
        draft={c.scenarios[0]!}
        activeId={c.scenarios[0]!.id}
        fromToday={fromToday}
        variant="hero"
        nominalMode={nominalMode}
        hiddenIds={c.hiddenIds}
        onToggleVisible={() => {}}
      />
    </AssumedInflationContext.Provider>
  )
}

const text = (el: Element | null) => (el?.textContent ?? '').trim()

/**
 * The card's rows as name and figure, an ended row's figure with the year it ended in: from beside its figure where the
 * lines ended in different years, from the title where they share one. An ended row is the one whose figure has a ring.
 */
function cardRows(): string[][] {
  const card = screen.getByRole('tooltip')
  const sharedEnd = /ended (\d{4})$/.exec(text(card.querySelector('p')))?.[1]
  return within(card)
    .getAllByRole('listitem')
    .map((li) => {
      const value = text(li.querySelector(`.${chartStyles.tooltipValue}`))
      const ended = li.querySelector(`.${chartStyles.tooltipValue} .${chartStyles.tooltipEndedRing}`) !== null
      const own = li.querySelector(`.${chartStyles.tooltipEnded}`) !== null
      return [
        text(li.querySelector(`.${chartStyles.tooltipLabel}`)),
        ended && !own ? `${value} (ended ${sharedEnd ?? 'missing'})` : value,
      ]
    })
}

/** The list's rows that are drawn, as name and figure. */
function listRows(root: HTMLElement): string[][] {
  const list = root.querySelector(`ul.${legendStyles.list}`)!
  return [...list.querySelectorAll('li')]
    .filter((li) => !li.querySelector(`.${legendStyles.rowHidden}`))
    .map((li) => [text(li.querySelector(`.${legendStyles.label}`)), text(li.querySelector(`.${legendStyles.value}`))])
}

const cardTitle = () => text(screen.getByRole('tooltip').querySelector('p'))

/** Presses every year of the window shown, first to last, and compares the card with the list at each. */
function compareEveryYear(
  svg: Element,
  root: HTMLElement,
  window: string,
): number {
  fireEvent.keyDown(svg, { key: 'End' })
  const last = cardTitle()
  fireEvent.keyDown(svg, { key: 'Home' })
  let compared = 0
  for (let step = 0; step < 60; step++) {
    const rows = cardRows()
    expect(rows, `${window}, ${cardTitle()}`).toEqual(listRows(root))
    expect(rows.length).toBeGreaterThan(0)
    compared++
    if (cardTitle() === last) break
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
  }
  return compared
}

afterEach(() => installFakeMatchMedia())

describe('the plan chart’s card on a phone', () => {
  // A test per money view, so that neither comes near the time limit on a slow runner.
  const VIEWS = CASES.flatMap((c) => [
    { name: `today’s money, ${c.name}`, c, nominalMode: false },
    { name: `future money, ${c.name}`, c, nominalMode: true },
  ])
  it.each(VIEWS)('says what the list says at every year of every window: $name', ({ c, nominalMode }) => {
    installFakeMatchMedia((q) => q === NARROW_MQ || q === DOCK_MQ)
    const { container } = render(<Chart c={c} nominalMode={nominalMode} />)
    const svg = container.querySelector('svg[role="img"]')!
    svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    const windows = screen.getAllByRole('radio').map((r) => r.getAttribute('aria-label') ?? text(r))
    let compared = 0
    for (const name of windows) {
      fireEvent.click(screen.getByRole('radio', { name }))
      compared += compareEveryYear(svg, container, name)
    }
    expect(compared).toBeGreaterThan(20)
  })

  it('covers what it should: a later start, an end, a negative and a seven-figure value, a hidden line', () => {
    installFakeMatchMedia((q) => q === NARROW_MQ || q === DOCK_MQ)
    const { container } = render(<Chart c={CASES[2]!} nominalMode={false} />)
    const svg = container.querySelector('svg[role="img"]')!
    svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    fireEvent.keyDown(svg, { key: 'Home' })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    const early = cardRows()
    expect(early.find(([n]) => n === later.name)?.[1]).toBe('starts Jul 2027')
    const laterRow = within(screen.getByRole('tooltip')).getByText(later.name).closest('li')!
    expect(laterRow.querySelector(`.${chartStyles.tooltipValue}`)).toHaveClass(chartStyles.tooltipStatus!)
    fireEvent.keyDown(svg, { key: 'End' })
    const end = cardRows()
    expect(end.map(([n]) => n)).not.toContain(hidden.name)
    expect(end.find(([n]) => n === short.name)?.[1]).toMatch(/\(ended 2038\)$/)
    expect(end.find(([n]) => n === underwater.name)?.[1]).toMatch(/^-/)
    expect(end.find(([n]) => n === rich.name)?.[1]).toMatch(/^\d+,\d+M €/)
    expect(end).toHaveLength(6)
    expect(screen.getByRole('tooltip').querySelector('ul')).toHaveClass(chartStyles.tooltipOneLine!)
  })

  // The plan from today ends as many years after its check-in as the plan runs, so which year that is turns on the day of
  // the check-in: on 31 December it is the other lines' own and on 1 January the next.
  const half = { ...plan, planStartDate: '2026-07-01' }
  const longer = samplePlan({
    id: 8,
    name: 'Longest',
    sortOrder: 7,
    isActive: false,
    planStartDate: '2025-03-01',
    horizonYears: 34,
  })
  it.each([
    { day: '2026-07-31', ends: '2056' },
    { day: '2026-12-31', ends: '2056' },
    { day: '2027-01-01', ends: '2057' },
    { day: '2027-01-31', ends: '2057' },
    { day: '2028-02-29', ends: '2058' },
    { day: '2028-12-31', ends: '2058' },
    { day: '2029-01-01', ends: '2059' },
  ])('says which year each line ended in with a check-in on $day', ({ day, ends }) => {
    installFakeMatchMedia((q) => q === NARROW_MQ || q === DOCK_MQ)
    const fromToday = planFromToday(half, { investedCents: 9_000_000, date: day }, RATE)
    const { container } = render(
      <Chart c={{ name: day, scenarios: [half, longer] }} nominalMode={false} fromToday={fromToday} />,
    )
    const svg = container.querySelector('svg[role="img"]')!
    svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(compareEveryYear(svg, container, day)).toBeGreaterThan(30)
    const figureOf = (name: RegExp) => cardRows().find(([label]) => name.test(label!))?.[1]
    expect(figureOf(/, from today$/)).toMatch(new RegExp(`\\(ended ${ends}\\)$`))
    expect(figureOf(/^Plan( \(editing\))?$/)).toMatch(/\(ended 2056\)$/)
    expect(cardTitle()).toBe(ends === '2056' ? '2059 · ended 2056' : '2059')
  })
})
