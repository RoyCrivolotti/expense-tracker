import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import {
  planFromToday,
  projectNetWorth,
  scenarioToParams,
  valueOnAxisAt,
  yearsBetween,
  type YearPoint,
} from '#src/engine/index.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { SAMPLE_MILESTONES, TEST_INFLATION_RATES, samplePlan } from '#src/testing/samplePlan.ts'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { formatMoneyShort } from '../chartTheme'
import { scenarioToDraft } from '../scenarioDraft'
import { NARROW_MQ } from '../useGoalsNarrow'
import { NetWorthChart } from './NetWorthChart'
import { ScenarioComparison } from './ScenarioComparison'
import { createHeroLegendStore } from './heroLegendStore'

/**
 * The chips above a phone's chart state figures, so each is held to where the figure comes from: the engine's own
 * projection, and the other places the screen says it (the chips of a wide screen, the list under the chart, the title,
 * the comparison table). The plans are invented and each does something a figure can go wrong on.
 */
const ORIGIN = '2026-01-01'
const plan = samplePlan({ id: 1, name: 'Plan', sortOrder: 0, isActive: true, planStartDate: ORIGIN })
const other = (
  id: number,
  name: string,
  patch: Partial<GoalScenario>,
) => samplePlan({ id, name, sortOrder: id, isActive: false, planStartDate: ORIGIN, color: '#f59e0b', ...patch })

const later = other(2, 'Later', { planStartDate: '2027-07-01', startInvestedCents: 7_000_000 })
const shorter = other(3, 'Shorter', { horizonYears: 20, housePurchaseYear: null })
/** A house that takes more than the portfolio holds. */
const bigHouse = other(4, 'Big house', { housePriceCents: 90_000_000, housePurchaseYear: 2, downPaymentFraction: 0.5 })
const shrinking = other(5, 'Shrinking', {
  expectedRealReturn: -0.05,
  monthlyContributionCents: 0,
  housePurchaseYear: null,
})
const ALL = [plan, later, shorter, bigHouse, shrinking]

interface View {
  rate: number
  nominal: boolean
  scenarios?: GoalScenario[]
  fromToday?: boolean
  /** The rate a preview of the Nominal view draws at. */
  preview?: number
}

const checkin = { investedCents: 9_000_000, date: '2027-03-05' }

const NONE: ReadonlySet<number> = new Set()

function Chart({
  view,
  store,
  hidden = NONE,
}: {
  view: View
  store?: ReturnType<typeof createHeroLegendStore>
  hidden?: ReadonlySet<number> | undefined
}) {
  const scenarios = view.scenarios ?? ALL
  return (
    <AssumedInflationContext.Provider value={view.rate}>
      <NetWorthChart
        milestones={SAMPLE_MILESTONES}
        scenarios={scenarios}
        draft={scenarios[0]!}
        activeId={scenarios[0]!.id}
        variant="hero"
        nominalMode={view.nominal}
        viewInflation={view.preview ?? null}
        hiddenIds={hidden}
        onToggleVisible={() => undefined}
        fromToday={view.fromToday ? planFromToday(scenarios[0]!, checkin, view.preview ?? view.rate) : null}
        legendStore={store}
      />
    </AssumedInflationContext.Provider>
  )
}

interface Chip {
  euros: number
  ownEnd: string | null
  text: string
}

const chipList = (root: ParentNode) => root.querySelector<HTMLElement>('[data-line-chips]')!

/** Every chip by its line's name, with the amount it states. */
function chipsIn(root: ParentNode): Map<string, Chip> {
  return new Map(
    within(chipList(root))
      .getAllByRole('switch')
      .map((chip) => {
        const [name, amount] = [...chip.querySelectorAll('[class*="name"], [class*="figure"]:not([class*="Line"])')]
        const text = chip.textContent ?? ''
        return [
          name!.textContent,
          {
            euros: Number((amount?.textContent ?? '').replace(/[^\d-−]/g, '').replace('−', '-')),
            ownEnd: /\((.*)\)/.exec(text)?.[1] ?? null,
            text,
          },
        ]
      }),
  )
}

let io: ReturnType<typeof installFakeIntersectionObserver>

function onPhone(
  view: View,
  hidden?: ReadonlySet<number>,
) {
  installFakeMatchMedia((q) => q === NARROW_MQ)
  io = installFakeIntersectionObserver()
  return render(<Chart view={view} hidden={hidden} />)
}

const restYearOf = () => Number(/^In (\d{4})\./.exec(screen.getByText(/Tap a line/).textContent ?? '')?.[1])

/** What the engine says a line is worth `year` years into the axis, in the money shown, or on the line's last day. */
function engineEuros(
  s: GoalScenario,
  year: number,
  { rate, nominal, preview }: View,
  read: (p: YearPoint) => number = (p) => p.investedCents,
): number {
  const r = preview ?? rate
  const points = projectNetWorth(scenarioToParams(s, r)).map((p) => ({ ...p, investedCents: read(p) }))
  const offset = yearsBetween(ORIGIN, s.planStartDate!)
  const there = valueOnAxisAt(points, offset, r, year)
  const at = there == null ? offset + s.horizonYears : year
  const real = there ?? points.at(-1)!.investedCents / Math.pow(1 + r, offset)
  return (real * (nominal ? Math.pow(1 + r, at) : 1)) / 100
}

afterEach(() => installFakeMatchMedia())

const VIEWS: View[] = TEST_INFLATION_RATES.flatMap((rate) => [
  { rate, nominal: false },
  { rate, nominal: true },
])
const nameOf = (v: View) =>
  `${v.nominal ? 'nominal' : "in the axis' own euros"}, inflation ${v.rate * 100}%${v.preview === undefined ? '' : `, previewed at ${v.preview * 100}%`}`

describe.each([...VIEWS, { rate: 0.02, nominal: true, preview: 0.04 }])(
  'the chips, $rate $nominal $preview',
  (view) => {
    it(`state the engine's invested figure in the one year they name (${nameOf(view)})`, () => {
      const { container } = onPhone(view)
      // The shortest of the five ends in 2046, so that is the last year all of them reach.
      expect(restYearOf()).toBe(2046)
      const chips = chipsIn(container)
      expect([...chips.keys()].sort()).toEqual(ALL.map((s) => s.name).sort())
      for (const s of ALL) {
        const chip = chips.get(s.name)!
        expect(Math.abs(chip.euros - engineEuros(s, 20, view))).toBeLessThanOrEqual(1)
        expect(chip.ownEnd).toBeNull()
      }
      // A plan with a house is worth more than what is invested; the chart draws the invested part, and so do the chips.
      const netWorth = engineEuros(plan, 20, view, (p) => p.netWorthCents)
      expect(Math.abs(chips.get('Plan')!.euros - netWorth)).toBeGreaterThan(1000)
    })

    it('state the figures the chips of a wide screen, the title, and the list pressed at that year state', () => {
      const v = { ...view, fromToday: true }
      const phone = onPhone(v)
      const chips = chipsIn(phone.container)
      const title = phone.container.querySelector('[class*="heroTitle"], h2, h3')?.textContent ?? ''
      // The year itself is pressed: the list then reads what the chips read at rest.
      const svg = phone.container.querySelector('svg[role="img"]')!
      fireEvent.keyDown(svg, { key: 'Home' })
      for (let i = 0; i < 20; i++) fireEvent.keyDown(svg, { key: 'ArrowRight' })
      const list = [...phone.container.querySelectorAll('ul:not([data-line-chips]) > li')].map((li) => li.textContent)
      phone.unmount()

      installFakeMatchMedia()
      const store = createHeroLegendStore()
      render(<Chart view={v} store={store} />)
      const wide = store.get()
      const wideOf = (name: string) => wide.find((i) => i.label.replace(' (editing)', '') === name)
      for (const s of ALL) {
        const cents = wideOf(s.name)!.valueCents!
        expect(chips.get(s.name)!.euros).toBe(Math.round(cents / 100) + 0)
        const short = formatMoneyShort(cents, EU_MONEY_FORMAT)
        expect(list.some((row) => row?.startsWith(s.name) && row.includes(short))).toBe(true)
      }
      expect(title).toContain(formatMoneyShort(wideOf('Plan')!.valueCents!, EU_MONEY_FORMAT))
      const today = chips.get('Plan, from today')!
      const row = list.find((r) => r?.startsWith('Plan, from today'))!
      expect(row).toContain(formatMoneyShort(today.euros * 100, EU_MONEY_FORMAT))
    })
  },
)

describe('the chips beside the comparison table', () => {
  it.each(VIEWS.filter((v) => !v.nominal))(
    'read its Invested column, not its net worth, at inflation $rate',
    (view) => {
      const { container, unmount } = onPhone(view)
      const chips = chipsIn(container)
      unmount()
      render(
        <AssumedInflationContext.Provider value={view.rate}>
          <ScenarioComparison scenarios={ALL} draft={scenarioToDraft(plan)} includeDraft={false} />
        </AssumedInflationContext.Provider>,
      )
      const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '')
      const invested = heads.findIndex((h) => /^Invested/.test(h))
      expect(invested).toBeGreaterThan(0)
      for (const s of ALL) {
        const row = screen.getAllByRole('row').find((r) => r.textContent?.startsWith(s.name))!
        const cell = row.children[invested]
        expect(cell).toHaveTextContent(formatMoneyShort(chips.get(s.name)!.euros * 100, EU_MONEY_FORMAT))
      }
    },
  )
})

describe('a line with nothing in the year the chips share', () => {
  const view: View = { rate: 0.02, nominal: false }

  it('gives its own last figure and the year it ended, where no year is reached by every line', () => {
    const first = samplePlan({ id: 1, name: 'First', planStartDate: ORIGIN, horizonYears: 5 })
    const second = other(2, 'Second', { planStartDate: '2032-01-01', horizonYears: 10 })
    for (const nominal of [false, true]) {
      const { container, unmount } = onPhone({ ...view, nominal, scenarios: [first, second] })
      expect(restYearOf()).toBe(2042)
      const chip = chipsIn(container).get('First')!
      expect(chip.ownEnd).toBe('ended 2031')
      expect(Math.abs(chip.euros - engineEuros(first, 16, { ...view, nominal }))).toBeLessThanOrEqual(1)
      expect(chipsIn(container).get('Second')!.ownEnd).toBeNull()
      unmount()
    }
  })

  it('gives the end still ahead of a plan that starts after the window', () => {
    const late = other(2, 'Late', { planStartDate: '2033-07-01', horizonYears: 25 })
    const { container } = onPhone({ ...view, scenarios: [plan, late] })
    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    expect(restYearOf()).toBe(2031)
    const chip = chipsIn(container).get('Late')!
    expect(chip.ownEnd).toBe('ends 2058')
    expect(Math.abs(chip.euros - engineEuros(late, 5, view))).toBeLessThanOrEqual(1)
  })

  it('counts the years of plans that all start on one day', () => {
    const { container } = onPhone({ ...view, scenarios: [plan, shorter], fromToday: true })
    expect(screen.getByText('Year 30. Tap a line to hide or show it.')).toBeInTheDocument()
    const chips = chipsIn(container)
    expect(chips.get('Shorter')!.ownEnd).toBe('ended year 20')
    expect(Math.abs(chips.get('Shorter')!.euros - engineEuros(shorter, 30, view))).toBeLessThanOrEqual(1)
    expect(chips.get('Plan')!.ownEnd).toBeNull()
  })

  /**
   * A plan from today ends part of the way through a year of the axis, since it starts at the check-in. Every amount any
   * place gives it (the chips with each of `hides` hidden, the list and the card at every year), by the year it is said for.
   */
  function saidOfFromToday(
    v: View,
    name: string,
    hides: string[][],
  ): Map<string, Set<string>> {
    const said = new Map<string, Set<string>>()
    const say = (
      year: string,
      figure: string,
    ) => said.set(year, (said.get(year) ?? new Set()).add(figure))
    for (const names of hides) {
      const { container, unmount } = onPhone(
        v,
        new Set(v.scenarios!.filter((s) => names.includes(s.name)).map((s) => s.id)),
      )
      const rest = /^(?:In )?(.*?)\. Tap/.exec(screen.getByText(/Tap a line/).textContent)![1]!
      const chip = chipsIn(container).get(name)!
      say(
        (chip.ownEnd?.replace(/^ended /, '') ?? rest).toLowerCase(),
        formatMoneyShort(chip.euros * 100, EU_MONEY_FORMAT),
      )
      const svg = container.querySelector('svg[role="img"]')!
      svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
      fireEvent.keyDown(svg, { key: 'Home' })
      act(() => io.emit(0.5))
      for (let i = 0; i < 45; i++) {
        const year = container.querySelector('[class*="yearHeader"]')!.textContent
        const row = [...container.querySelectorAll('ul:not([data-line-chips]) > li')].find((li) =>
          li.textContent.startsWith(name),
        )!
        const inList = row.textContent.slice(name.length)
        const inCard = [...screen.getByRole('tooltip').querySelectorAll('li')].find((li) =>
          li.textContent.startsWith(name),
        )!
        const figure = /^[\d.,]+[kM]? €/.exec(inList)?.[0]
        expect(inCard).toHaveTextContent(figure ?? '-')
        if (figure) say((/\(ended (.*)\)/.exec(inList)?.[1] ?? year).toLowerCase(), figure)
        fireEvent.keyDown(svg, { key: 'ArrowRight' })
      }
      unmount()
    }
    return said
  }

  it.each([false, true])('gives the plan from today one figure for the year it ends in (nominal: %s)', (nominal) => {
    const long = other(2, 'Long', { horizonYears: 40 })
    const v = {
      ...view,
      nominal,
      scenarios: [
        { ...shorter, name: 'Short' },
        { ...long, id: 9 },
      ],
      fromToday: true,
    }
    const said = saidOfFromToday(v, 'Short, from today', [[], ['Long']])
    for (const [year, figures] of said) expect([year, [...figures]]).toEqual([year, [[...figures][0]]])
    // It starts 1.2 years in and runs 20, so it is past the axis' year 21 when it ends.
    expect([...said.keys()]).toContain('year 21')
    const { container } = onPhone(v)
    const chip = chipsIn(container).get('Short, from today')!
    expect(chip.ownEnd).toBe('ended year 21')
    const points = projectNetWorth(scenarioToParams(planFromToday(v.scenarios[0]!, checkin, 0.02)!.scenario, 0.02))
    const real = valueOnAxisAt(points, yearsBetween(ORIGIN, checkin.date), 0.02, 21)! / 100
    // The drawn line is straight between its own years, so a nominal figure between two is a little over the curve's.
    expect(Math.abs(chip.euros / (nominal ? real * Math.pow(1.02, 21) : real) - 1)).toBeLessThan(0.001)
  })

  it.each([
    // It ends in March 2032: on this axis just past the place for 2032, on the next one before it.
    ['2026-01-01', false],
    ['2026-01-01', true],
    ['2026-07-01', false],
    ['2026-07-01', true],
  ])('does so on a calendar too, in the list and the card as well (from %s, nominal: %s)', (start, nominal) => {
    const first = samplePlan({ id: 1, name: 'First', planStartDate: start, horizonYears: 5 })
    const second = other(2, 'Second', { planStartDate: '2033-01-01', horizonYears: 10 })
    const v = { ...view, nominal, scenarios: [first, second], fromToday: true }
    const said = saidOfFromToday(v, 'First, from today', [[]])
    for (const [year, figures] of said) expect([year, [...figures]]).toEqual([year, [[...figures][0]]])
    const { container } = onPhone(v)
    const chip = chipsIn(container).get('First, from today')!
    expect(chip.ownEnd).toBe('ended 2032')
    expect([...said.keys()].sort().at(-1)).toBe('2032')
    // The axis' own 2032 where the line reaches it, its last day's figure where it ends before that.
    const points = projectNetWorth(scenarioToParams(planFromToday(first, checkin, 0.02)!.scenario, 0.02))
    const startsAt = yearsBetween(start, checkin.date)
    const at = Math.min(startsAt + 5, 6)
    const real = valueOnAxisAt(points, startsAt, 0.02, at)! / 100
    expect(Math.abs(chip.euros / (nominal ? real * Math.pow(1.02, at) : real) - 1)).toBeLessThan(0.001)
    fireEvent.keyDown(container.querySelector('svg[role="img"]')!, { key: 'End' })
    const row = screen.getByText('First, from today', { selector: 'li > span' }).closest('li')
    expect(row).toHaveTextContent(`${formatMoneyShort(chip.euros * 100, EU_MONEY_FORMAT)} (ended 2032)`)
  })
})
