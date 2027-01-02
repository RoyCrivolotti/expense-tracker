import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import { formatCentsCompact, projectNetWorth, scenarioToParams } from '#src/engine/index.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { SAMPLE_MILESTONES, samplePlan } from '#src/testing/samplePlan.ts'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { formatMoneyShort } from '../chartTheme'
import { NARROW_MQ } from '../useGoalsNarrow'
import { houseOnCalendar, place } from './comparisonCalendar'
import { createHeroLegendStore } from './heroLegendStore'
import { NetWorthChart } from './NetWorthChart'
import { PHONE_MQ } from './sheetOrientation'

/**
 * Which years a home's purchase is listed under, on every screen that lists it: the phone's sheet of a year, the chart
 * on the whole screen with its values docked and floated, the list under a tablet's chart, and under a computer's with
 * the scenarios above it or below. All of them on invented plans.
 */
type ChartProps = Partial<Parameters<typeof NetWorthChart>[0]>

interface Case extends ChartProps {
  scenarios: GoalScenario[]
  rate?: number
}

function Chart({ rate = 0.02, scenarios, ...rest }: Case) {
  return (
    <AssumedInflationContext.Provider value={rate}>
      <NetWorthChart
        milestones={SAMPLE_MILESTONES}
        scenarios={scenarios}
        draft={scenarios[0]!}
        activeId={scenarios[0]!.id}
        variant="hero"
        onToggleVisible={() => undefined}
        {...rest}
      />
    </AssumedInflationContext.Provider>
  )
}

const PHONE = [NARROW_MQ, PHONE_MQ, '(hover: none)']
const chartOf = (root: Element) => root.querySelector('svg[role="img"]')!
const fullScreen = () => screen.getByRole('dialog', { name: /full screen/ })
const openFullScreen = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Open the chart full screen' }))
  return fullScreen()
}

interface Screen {
  name: string
  media: string[]
  /** Has the scenarios in chips above the chart, as a computer's page does. */
  chipsAbove: boolean
  /** Goes to where the years are read from and answers with it. */
  open: (container: HTMLElement) => HTMLElement
  /** The first year of the axis, and the one after. */
  first: (root: HTMLElement) => void
  next: (root: HTMLElement) => void
  /** How it writes an amount: in full, or shortened. */
  write: typeof formatMoneyShort
}

const byKey = {
  first: (root: HTMLElement) => void fireEvent.keyDown(chartOf(root), { key: 'Home' }),
  next: (root: HTMLElement) => void fireEvent.keyDown(chartOf(root), { key: 'ArrowRight' }),
  write: formatMoneyShort,
}

const SCREENS: Screen[] = [
  {
    name: 'the sheet of a year on a phone',
    media: PHONE,
    chipsAbove: false,
    open: (container) => {
      fireEvent.keyDown(chartOf(container), { key: 'Home' })
      fireEvent.click(screen.getByRole('button', { name: / in full / }))
      return screen.getByRole('dialog')
    },
    first: () => undefined,
    next: (root) => void fireEvent.click(within(root).getByRole('button', { name: 'Next year' })),
    write: formatCentsCompact,
  },
  {
    name: 'the whole screen, values docked',
    media: PHONE,
    chipsAbove: false,
    open: openFullScreen,
    ...byKey,
  },
  {
    name: 'the whole screen, values in the card',
    media: PHONE,
    chipsAbove: false,
    open: () => {
      const root = openFullScreen()
      fireEvent.click(within(root).getByRole('button', { name: 'Float the values over the chart' }))
      return root
    },
    ...byKey,
  },
  { name: 'a tablet', media: [NARROW_MQ], chipsAbove: false, open: (container) => container, ...byKey },
  { name: 'a computer', media: [], chipsAbove: true, open: (container) => container, ...byKey },
  {
    name: 'a computer with its list below the chart',
    media: [],
    chipsAbove: false,
    open: (container) => container,
    ...byKey,
  },
]

/** Every purchase on show: its heading and its amounts by name. */
const purchases = (root: HTMLElement) =>
  [...root.querySelectorAll('[class*="breakdownHeader"]')].map((header) => ({
    title: header.textContent,
    rows: Object.fromEntries(
      [...header.parentElement!.querySelectorAll('li')].map((li) => [
        li.children[0]!.textContent,
        li.children[1]!.textContent,
      ]),
    ),
  }))

function show(
  on: Screen,
  view: Case,
) {
  installFakeMatchMedia((q) => on.media.includes(q))
  installFakeIntersectionObserver()
  const store = { legendStore: on.chipsAbove ? createHeroLegendStore() : undefined }
  const utils = render(<Chart {...view} {...store} />)
  return {
    ...utils,
    root: on.open(utils.container),
    change: (next: Case) => utils.rerender(<Chart {...next} {...store} />),
  }
}

/** The years each purchase is listed under, by its heading, reading every year from `from` to `to`. */
function listing(
  on: Screen,
  root: HTMLElement,
  from: number,
  to: number,
): Record<string, string[]> {
  const found = new Map<string, string[]>()
  on.first(root)
  for (let year = from; year <= to; year++) {
    for (const { title } of purchases(root)) found.set(title, [...(found.get(title) ?? []), String(year)])
    on.next(root)
  }
  return Object.fromEntries(found)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']

const plan = (
  id: number,
  name: string,
  over: Partial<GoalScenario>,
) => samplePlan({ id, name, sortOrder: id, isActive: id === 1, horizonYears: 14, ...over })

/** One plan for each month, every one buying in 2036, with a start, balance, payment and price of its own. */
const buyers = MONTHS.map((month, i) =>
  plan(i + 2, `Buys in ${month}`, {
    planStartDate: `${2026 + (i % 4)}-${String(i + 1).padStart(2, '0')}-15`,
    housePurchaseYear: 10 - (i % 4),
    startInvestedCents: 20_000_000 + i * 3_100_000,
    monthlyContributionCents: 50_000 + i * 17_000,
    housePriceCents: 21_000_000 + i * 1_300_000,
    downPaymentFraction: 0.1 + i * 0.03,
    expectedRealReturn: 0.01 + i * 0.005,
    horizonYears: 11 + (i % 5),
  }),
)

const ONE_YEAR = ['2036']
const AND_THE_NEXT = ['2036', '2037']
const AND_THE_LAST = ['2035', '2036']

/**
 * The chart reads a year on the day of the year its axis starts on. A purchase is in the year it is made, and in the
 * year read nearest to it where that is another one.
 */
const AXES = [
  {
    axis: '2025-01-01',
    under: [...Array<string[]>(6).fill(ONE_YEAR), ...Array<string[]>(6).fill(AND_THE_NEXT)],
  },
  {
    axis: '2025-03-01',
    under: [...Array<string[]>(8).fill(ONE_YEAR), ...Array<string[]>(4).fill(AND_THE_NEXT)],
  },
  {
    axis: '2024-12-01',
    under: [...Array<string[]>(5).fill(AND_THE_LAST), ...Array<string[]>(7).fill(ONE_YEAR)],
  },
]

afterEach(() => installFakeMatchMedia())

describe.each(SCREENS)('a home’s purchase on $name', (on) => {
  it.each(AXES.flatMap((row) => [false, true].map((nominalMode) => ({ ...row, nominalMode }))))(
    'is in the year it is made, in all twelve months, on an axis from $axis, nominal $nominalMode',
    ({ axis, under, nominalMode }) => {
      const first = plan(1, 'First', { planStartDate: axis, housePurchaseYear: null })
      const { root } = show(on, { scenarios: [first, ...buyers], nominalMode, rate: 0.03 })
      const expected = MONTHS.map((month, i) => [
        `Buys in ${month}, bought ${month} 2036, in ${2026 + (i % 4)} euros`,
        under[i],
      ])
      expect(listing(on, root, Number(axis.slice(0, 4)), 2040)).toEqual(Object.fromEntries(expected))
    },
  )

  const first = plan(1, 'First', { planStartDate: '2025-03-01', housePurchaseYear: null })
  const buys = (over: Partial<GoalScenario>) => plan(2, 'Buyer', over)

  it.each([
    {
      name: 'in the month the axis starts, by the plan the axis starts with',
      scenarios: [
        plan(1, 'First', { planStartDate: '2025-03-01', housePurchaseYear: 4 }),
        buys({ planStartDate: '2025-09-20', housePurchaseYear: null }),
      ],
      expected: { 'First (editing), bought Mar 2029': ['2029'] },
    },
    {
      name: 'in the month the axis starts, by a plan that starts some days after it',
      scenarios: [first, buys({ planStartDate: '2025-03-20', housePurchaseYear: 4 })],
      expected: { 'Buyer, bought Mar 2029, in 2025 euros': ['2029'] },
    },
    {
      name: 'in the first year of its plan',
      scenarios: [first, buys({ planStartDate: '2026-10-15', housePurchaseYear: 1 })],
      expected: { 'Buyer, bought Oct 2027, in 2026 euros': ['2027', '2028'] },
    },
    {
      name: 'in the last year of its plan, the last of the chart',
      scenarios: [first, buys({ planStartDate: '2026-10-15', housePurchaseYear: 14 })],
      lastYear: 2041,
      expected: { 'Buyer, bought Oct 2040, in 2026 euros': ['2040', '2041'] },
    },
    {
      name: 'after its plan has ended, which is no purchase',
      scenarios: [first, buys({ planStartDate: '2026-10-15', housePurchaseYear: 12, horizonYears: 11 })],
      expected: {},
    },
    {
      name: 'before its plan, which starts owning it',
      scenarios: [first, buys({ planStartDate: '2026-10-15', housePurchaseYear: 0 })],
      expected: {},
    },
    {
      name: 'on a leap day’s anniversary',
      scenarios: [first, buys({ planStartDate: '2028-02-29', housePurchaseYear: 5 })],
      expected: { 'Buyer, bought Feb 2033, in 2028 euros': ['2033'] },
    },
    {
      name: 'in a year another plan buys in too',
      scenarios: [
        first,
        buys({ planStartDate: '2026-10-15', housePurchaseYear: 10 }),
        plan(3, 'Other', { planStartDate: '2028-07-01', housePurchaseYear: 8 }),
      ],
      expected: {
        'Buyer, bought Oct 2036, in 2026 euros': ['2036', '2037'],
        'Other, bought Jul 2036, in 2028 euros': ['2036'],
      },
    },
    {
      name: 'by a line that is hidden',
      scenarios: [
        first,
        buys({ planStartDate: '2026-10-15', housePurchaseYear: 10 }),
        plan(3, 'Other', { planStartDate: '2028-07-01', housePurchaseYear: 8 }),
      ],
      hiddenIds: new Set([2]),
      expected: { 'Other, bought Jul 2036, in 2028 euros': ['2036'] },
    },
  ])('made $name, is where it should be', ({ scenarios, hiddenIds, lastYear = 2039, expected }) => {
    const { root } = show(on, { scenarios, hiddenIds })
    // The sheet calls the plan being edited what its chip calls it.
    const listed = Object.entries(listing(on, root, 2025, lastYear)).map(([title, years]) => [
      title.replace(/^First,/, 'First (editing),'),
      years,
    ])
    expect(Object.fromEntries(listed)).toEqual(expected)
  })

  it.each([false, true])(
    'gives the plan’s own amounts for it, the same under both years, nominal %s',
    (nominalMode) => {
      const buyer = buys({ planStartDate: '2026-10-15', housePurchaseYear: 10, startInvestedCents: 31_000_000 })
      const { root } = show(on, { scenarios: [first, buyer], nominalMode, rate: 0.03 })
      on.first(root)
      Array.from({ length: 11 }, () => on.next(root))
      const made = purchases(root)
      on.next(root)
      expect(made).toHaveLength(1)
      expect(purchases(root)).toEqual(made)
      const points = projectNetWorth(scenarioToParams(buyer, 0.03))
      expect(made[0]!.rows).toMatchObject({
        'A year earlier': on.write(points[9]!.investedCents, EU_MONEY_FORMAT),
        'Left after buying': on.write(points[10]!.investedCents, EU_MONEY_FORMAT),
      })
    },
  )

  it('follows a plan edited to buy in another year while the year is read', () => {
    const before = plan(1, 'Mine', { planStartDate: '2026-10-15', housePurchaseYear: 10 })
    const other = plan(2, 'Other', { planStartDate: '2025-03-01', housePurchaseYear: null })
    const scenarios = [before, other]
    const { root, change } = show(on, { scenarios, draft: before, dirty: true, hiddenIds: new Set([1]) })
    on.first(root)
    Array.from({ length: 11 }, () => on.next(root))
    const titles = () => purchases(root).map(({ title }) => title)
    const edited = (housePurchaseYear: number | null) =>
      act(() => change({ scenarios, draft: { ...before, housePurchaseYear }, dirty: true, hiddenIds: new Set([1]) }))
    expect(titles()).toEqual(['Mine (editing), bought Oct 2036, in 2026 euros'])
    edited(7)
    expect(titles()).toEqual([])
    edited(9)
    expect(titles()).toEqual(['Mine (editing), bought Oct 2035, in 2026 euros'])
    edited(null)
    expect(titles()).toEqual([])
  })
})

describe('the room a computer keeps under the chart for a purchase', () => {
  it.each([
    { bought: 'in the last year shown, before the day it is read on', start: '2026-01-10', year: 9, kept: true },
    { bought: 'in the last year shown, soon after the day it is read on', start: '2026-05-10', year: 9, kept: true },
    { bought: 'late in the last year shown, past the end of the line', start: '2026-10-15', year: 9, kept: true },
    { bought: 'in the year after the last one shown', start: '2026-10-15', year: 10, kept: false },
    { bought: 'never', start: '2026-10-15', year: null, kept: false },
  ])('is there before a year is pointed at when it is made $bought: $kept', ({ start, year, kept }) => {
    const scenarios = [
      plan(1, 'First', { planStartDate: '2025-03-01', housePurchaseYear: null }),
      plan(2, 'Buyer', { planStartDate: start, housePurchaseYear: year }),
    ]
    const computer = SCREENS.find(({ chipsAbove }) => chipsAbove)!
    const { root } = show(computer, { scenarios })
    fireEvent.click(screen.getByRole('radio', { name: '10Y' }))
    expect(root.querySelector('[class*="slotReserved"]') !== null).toBe(kept)
    // It is for what the last year, 2035, lists.
    fireEvent.keyDown(chartOf(root), { key: 'End' })
    expect(purchases(root)).toHaveLength(Number(kept))
  })
})

describe('the month a home is bought in', () => {
  it.each(MONTHS.map((month, i) => ({ month, buyer: buyers[i]! })))(
    'is the one the comparison table gives, for $month',
    ({ month, buyer }) => {
      // The table writes "Sep" where the chart writes "Sept".
      expect(houseOnCalendar(place(buyer, '2025-03-01', 0.02))).toBe(`${month.slice(0, 3)} 2036`)
    },
  )
})
