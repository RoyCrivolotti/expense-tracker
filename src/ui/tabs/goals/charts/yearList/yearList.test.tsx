import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import {
  formatCentsCompact,
  planFromToday,
  projectNetWorth,
  scenarioToParams,
  valueOnAxisAt,
  yearsBetween,
} from '#src/engine/index.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { SAMPLE_MILESTONES, TEST_INFLATION_RATES, samplePlan } from '#src/testing/samplePlan.ts'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { setMotionDisabledForTests } from '#src/ui/hooks/motion.ts'
import { formatMoneyShort } from '#src/ui/tabs/goals/chartTheme.ts'
import { FROM_TODAY_LINE } from '#src/ui/tabs/goals/hiddenLines.ts'
import { NARROW_MQ } from '#src/ui/tabs/goals/useGoalsNarrow.ts'
import { NetWorthChart } from '../NetWorthChart'
import { PHONE_MQ } from '../sheetOrientation'

/**
 * The row under a phone's chart and the list it opens. The plans are invented, and each has something a figure can go
 * wrong on: a later start, a shorter run, a house it cannot pay for, a return below zero, a return of its own.
 */
const ORIGIN = '2026-01-01'
const plan = samplePlan({ id: 1, name: 'Plan', sortOrder: 0, isActive: true, planStartDate: ORIGIN })
const other = (
  id: number,
  name: string,
  patch: Partial<GoalScenario>,
) => samplePlan({ id, name, sortOrder: id, isActive: false, planStartDate: ORIGIN, color: '#f59e0b', ...patch })
const later = other(2, 'Later', { planStartDate: '2027-07-01', startInvestedCents: 7_000_000, horizonYears: 33 })
const shorter = other(3, 'Shorter', { horizonYears: 20, housePurchaseYear: null, monthlyContributionCents: 43_210 })
const bigHouse = other(4, 'Big house', { housePriceCents: 90_000_000, housePurchaseYear: 2, downPaymentFraction: 0.5 })
const shrinking = other(5, 'Shrinking', { expectedRealReturn: -0.05, monthlyContributionCents: 0, horizonYears: 27 })
const CALENDAR = [plan, later, shorter, bigHouse, shrinking]
const SAME_START = [plan, shorter, bigHouse, shrinking]
const checkin = { investedCents: 9_000_000, date: '2028-03-05' }

interface View {
  rate: number
  nominal: boolean
  preview?: number
  scenarios?: GoalScenario[]
  hidden?: number[]
  dirty?: boolean
  draft?: Partial<GoalScenario>
  /** Without a check-in there is no plan from today. */
  noCheckin?: boolean
}

function Chart({ view }: { view: View }) {
  const scenarios = view.scenarios ?? CALENDAR
  const draft = { ...scenarios[0]!, ...view.draft }
  return (
    <AssumedInflationContext.Provider value={view.rate}>
      <NetWorthChart
        milestones={SAMPLE_MILESTONES}
        scenarios={scenarios}
        draft={draft}
        activeId={scenarios[0]!.id}
        dirty={view.dirty ?? false}
        variant="hero"
        nominalMode={view.nominal}
        viewInflation={view.preview ?? null}
        hiddenIds={new Set(view.hidden)}
        onToggleVisible={() => undefined}
        fromToday={view.noCheckin ? null : planFromToday(draft, checkin, view.preview ?? view.rate)}
      />
    </AssumedInflationContext.Provider>
  )
}

let io: ReturnType<typeof installFakeIntersectionObserver>
let media: ReturnType<typeof installFakeMatchMedia>

beforeEach(() => {
  media = installFakeMatchMedia((q) => q === NARROW_MQ || q === PHONE_MQ || q === '(hover: none)')
  io = installFakeIntersectionObserver()
})
afterEach(() => {
  installFakeMatchMedia()
  setMotionDisabledForTests(true)
})

function show(view: View) {
  const utils = render(<Chart view={view} />)
  const svg = utils.container.querySelector('svg[role="img"]')!
  svg.parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
  return { ...utils, svg }
}

/** Presses a year with the keyboard, which a finger does the same way. */
function press(
  svg: Element,
  index: number,
) {
  fireEvent.keyDown(svg, { key: 'Home' })
  for (let i = 0; i < index; i++) fireEvent.keyDown(svg, { key: 'ArrowRight' })
  act(() => io.emit(0.5))
}

const row = () => screen.getByRole('button', { name: /^(Press the chart|.* in full )/ })
const sheet = () => screen.getByRole('dialog')
const open = () => fireEvent.click(row())
const step = (to: 'Previous' | 'Next') => fireEvent.click(within(sheet()).getByRole('button', { name: `${to} year` }))

/** The lines of the open sheet by name: what each says after it, and its figure in euros. */
function lines(): Map<string, { text: string; euros: number | null; figure: string | null; hidden: boolean }> {
  return new Map(
    [...sheet().querySelectorAll<HTMLElement>('[data-year-list] > li')].map((li) => {
      const name = li.querySelector('[class*="name"]')!.textContent
      const figure = li.querySelector('[class*="figure"]')?.textContent ?? null
      return [
        name,
        {
          text: li.textContent.slice(name.length).trim(),
          figure,
          euros: figure === null ? null : Number(figure.replace(/[^\d-−]/g, '').replace('−', '-')),
          hidden: /Hidden on the chart/.test(li.textContent),
        },
      ]
    }),
  )
}

/** The engine's own figure in a year of the axis, in the money shown: null before the start, the last one past the end. */
function engineEuros(
  s: GoalScenario,
  year: number,
  { rate, nominal, preview }: View,
): number | null {
  const r = preview ?? rate
  const points = projectNetWorth(scenarioToParams(s, r))
  const offset = yearsBetween(ORIGIN, s.planStartDate!)
  if (year < offset) return null
  const there = valueOnAxisAt(points, offset, r, year)
  const at = there == null ? offset + s.horizonYears : year
  const real = there ?? points.at(-1)!.investedCents / Math.pow(1 + r, offset)
  return (real * (nominal ? Math.pow(1 + r, at) : 1)) / 100
}

const VIEWS: View[] = [
  ...TEST_INFLATION_RATES.flatMap((rate) => [
    { rate, nominal: false },
    { rate, nominal: true },
  ]),
  { rate: 0.02, nominal: true, preview: 0.04 },
]

describe.each(VIEWS)('the list of a year, inflation $rate, nominal $nominal, previewed at $preview', (view) => {
  it('gives every line the engine’s own figure in every year, a hidden one too', () => {
    show({ ...view, hidden: [bigHouse.id] })
    open()
    for (let i = 0; i < 40; i++) step('Previous')
    for (let year = 0; year <= 34; year++) {
      expect(within(sheet()).getByRole('heading')).toHaveTextContent(String(2026 + year))
      const read = lines()
      expect([...read.keys()]).toEqual(['Later', 'Shorter', 'Big house', 'Shrinking', 'Plan', 'Plan, from today'])
      for (const s of CALENDAR) {
        const said = read.get(s.name)!
        const expected = engineEuros(s, year, view)
        if (expected === null) expect(said).toMatchObject({ euros: null, text: 'starts Jul 2027' })
        else expect(Math.abs(said.euros! - expected)).toBeLessThanOrEqual(1)
        const end = yearsBetween(ORIGIN, s.planStartDate!) + s.horizonYears
        expect(/ended (\d+)/.exec(said.text)?.[1] ?? null).toBe(year > end ? String(Math.floor(2026 + end)) : null)
      }
      step('Next')
    }
  })

  it.each([
    ['on a calendar', CALENDAR],
    ['counting plan years', SAME_START],
  ])('says what the card, the full-screen chart and the chips say (%s)', (_, scenarios) => {
    const { svg, container } = show({ ...view, scenarios })
    // The chips' own year first, which the list opens on while no year is pressed.
    const chips = [...container.querySelectorAll('[data-line-chips] [role="switch"]')].map((c) => c.textContent)
    open()
    for (const [name, { figure, text }] of lines()) {
      const chip = chips.find((c) => c.startsWith(name) && !/^, from today/.test(c.slice(name.length)))!
      expect(chip).toContain(figure!)
      expect(/ended (year )?\d+/.exec(chip)?.[0]).toBe(/ended (year )?\d+/.exec(text)?.[0])
    }
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Open the chart full screen' }))
    const full = screen.getByRole('dialog', { name: /full screen/ })
    const fullSvg = full.querySelector('svg[role="img"]')!
    const inFull: Map<number, string[]> = new Map()
    fireEvent.keyDown(fullSvg, { key: 'Home' })
    for (let year = 0; year <= 30; year++) {
      inFull.set(
        year,
        [...full.querySelectorAll('ul > li')].map((li) => li.textContent),
      )
      fireEvent.keyDown(fullSvg, { key: 'ArrowRight' })
    }
    fireEvent.click(within(full).getByRole('button', { name: /Close/ }))
    for (const year of [0, 1, 2, 3, 8, 19, 20, 21, 27, 28, 30]) {
      press(svg, year)
      const card = [...screen.getByRole('tooltip').querySelectorAll('li')].map((li) => li.textContent)
      open()
      for (const [name, { euros, text }] of lines()) {
        const said = card.find((c) => c.startsWith(name) && !/^, from today/.test(c.slice(name.length)))!
        const wide = inFull.get(year)!.find((c) => c.startsWith(name) && !/^, from today/.test(c.slice(name.length)))!
        // Both give a dash where the list says more: a line past its end in plan years, or one not started.
        if (/-$/.test(said)) expect(text).toMatch(/ended year|starts/)
        else if (euros === null) expect([said, wide].every((s) => s.includes('starts Jul 2027'))).toBe(true)
        else {
          const short = formatMoneyShort(euros * 100, EU_MONEY_FORMAT)
          expect(said).toContain(short)
          expect(wide).toContain(short)
        }
      }
      fireEvent.keyDown(document, { key: 'Escape' })
    }
  })

  it('gives a hidden line the figure it has while it is drawn, the plan being edited and the one from today too', () => {
    const read = (hidden: number[]) => {
      const { svg, unmount } = show({ ...view, hidden, dirty: true, draft: { monthlyContributionCents: 77_700 } })
      const said = [2, 14, 31].map((year) => {
        press(svg, year)
        open()
        const now = [...lines()].map(([name, { figure }]) => [name, figure])
        fireEvent.keyDown(document, { key: 'Escape' })
        return now
      })
      unmount()
      return said
    }
    const drawn = read([])
    expect(drawn[1]!.map(([name]) => name)).toContain('Plan (editing)')
    expect(read([later.id, -1, FROM_TODAY_LINE])).toEqual(drawn)
    expect(read([1, 2, 3, 4, 5, -1, FROM_TODAY_LINE])).toEqual(drawn)
  })
})

const REAL: View = { rate: 0.02, nominal: false }

describe('the row under a phone’s chart', () => {
  it('stands in for the list, says how to read a year, and names the one pressed with how many lines it lists', () => {
    const { svg, container } = show({ ...REAL, hidden: [2] })
    expect(container.querySelector('[class*="yearHeader"]')).toBeNull()
    expect(row()).toHaveAccessibleName('Press the chart to read any year All figures')
    expect(row()).toHaveAttribute('aria-haspopup', 'dialog')
    press(svg, 24)
    expect(row()).toHaveAccessibleName('2050 · all 6 lines in full Open')
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(row()).toHaveAccessibleName('Press the chart to read any year All figures')
  })

  it('counts one line and two in words', () => {
    const one = show({ ...REAL, scenarios: [plan], noCheckin: true })
    press(one.svg, 5)
    expect(row()).toHaveAccessibleName('Year 5 · the line in full Open')
    one.unmount()
    const two = show({ ...REAL, scenarios: [plan] })
    press(two.svg, 5)
    expect(row()).toHaveAccessibleName('Year 5 · both lines in full Open')
  })

  it('lays out both things it can say, whichever it says, so that a press does not change its height', () => {
    const { svg } = show(REAL)
    const layers = () => [...row().children].slice(1).map((c) => [c.textContent, c.getAttribute('aria-hidden')])
    const rest = layers()
    expect(rest).toEqual([
      ['Press the chart to read any year All figures', 'true'],
      ['2061 · all 6 lines in full Open', 'true'],
    ])
    press(svg, 24)
    expect(layers()).toEqual(rest)
  })

  it.each([
    ['a narrow window that is not a phone', (q: string) => q === NARROW_MQ],
    ['a wide screen', () => false],
    ['a phone on its side with the wide layout', (q: string) => q === PHONE_MQ],
  ])('is not there on %s', (_, matching) => {
    media.setMatching(matching)
    show(REAL)
    expect(screen.queryByText('All figures')).not.toBeInTheDocument()
  })
})

describe('the sheet the row opens', () => {
  it('opens on the year the chips are for while none is pressed, and says which money it is in', () => {
    const { unmount } = show(REAL)
    expect(screen.getByText(/^In 2046\. Tap a line/)).toBeInTheDocument()
    open()
    expect(screen.getByRole('dialog', { name: '2046' })).toHaveTextContent(
      'Invested portfolio in Jan 2046, in 2026 euros',
    )
    unmount()
    show({ ...REAL, nominal: true })
    open()
    expect(sheet()).toHaveTextContent('Invested portfolio in Jan 2046, in euros on your account in each year')
  })

  it('opens on the year pressed, not on the last one that was', () => {
    const { svg } = show(REAL)
    press(svg, 9)
    open()
    expect(screen.getByRole('dialog', { name: '2035' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(svg, { key: 'Escape' })
    open()
    expect(screen.getByRole('dialog', { name: '2046' })).toBeInTheDocument()
  })

  it('leaves the pressed year on the chart, through a tap on the row, the years stepped to and the way out', async () => {
    const user = userEvent.setup()
    const { svg, container } = show(REAL)
    act(() => (svg as unknown as HTMLElement).focus())
    press(svg, 9)
    const mark = () => container.querySelector('svg line[class*="crosshair"]')?.getAttribute('x1')
    const at = mark()
    expect(at).toBeDefined()
    await user.click(row())
    expect(mark()).toBe(at)
    await user.click(within(sheet()).getByRole('button', { name: 'Next year' }))
    await user.click(within(sheet()).getByRole('button', { name: 'Next year' }))
    expect(screen.getByRole('dialog', { name: '2037' })).toBeInTheDocument()
    expect(mark()).toBe(at)
    await user.click(within(sheet()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mark()).toBe(at)
    expect(row()).toHaveTextContent('2035')
    expect(row()).toHaveFocus()
    // A tap anywhere else lets go of it, as before.
    await user.click(document.body)
    expect(mark()).toBeUndefined()
  })

  it('keeps it where Safari gives the tapped row no focus, and lets go when the focus really leaves', () => {
    const { svg } = show(REAL)
    press(svg, 9)
    fireEvent.pointerDown(row())
    fireEvent.blur(svg, { relatedTarget: null })
    expect(row()).toHaveTextContent('2035')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.blur(svg, { relatedTarget: null })
    expect(row()).toHaveAccessibleName(/^Press the chart/)
  })

  it('keeps it where a screen reader opens the row with no pointer, and gives the row the focus afterwards', () => {
    const { svg } = show(REAL)
    act(() => (svg as unknown as HTMLElement).focus())
    press(svg, 9)
    // A click alone, which neither points anywhere nor focuses what it is on.
    open()
    expect(screen.getByRole('dialog', { name: '2035' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(row()).toHaveAccessibleName(/^2035/)
    expect(row()).toHaveFocus()
  })

  it('is opened, stepped and left by keyboard, with the focus kept on the arrow and given back to the row', async () => {
    const user = userEvent.setup()
    show(REAL)
    act(() => row().focus())
    await user.keyboard('{Enter}')
    const next = within(sheet()).getByRole('button', { name: 'Next year' })
    act(() => next.focus())
    await user.keyboard('{Enter}{Enter}')
    expect(screen.getByRole('dialog', { name: '2048' })).toBeInTheDocument()
    expect(next).toHaveFocus()
    expect(within(sheet()).getByRole('status')).toHaveTextContent('2048')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(row()).toHaveFocus()
  })

  it('stops at the first and the last year of the chart with the focus still on the arrow', async () => {
    const user = userEvent.setup()
    show(REAL)
    fireEvent.click(screen.getByRole('radio', { name: '5Y' }))
    open()
    const [previous, next] = ['Previous year', 'Next year'].map((name) => within(sheet()).getByRole('button', { name }))
    expect(screen.getByRole('dialog', { name: '2031' })).toBeInTheDocument()
    expect(next).toHaveAttribute('aria-disabled', 'true')
    await user.click(next!)
    expect(screen.getByRole('dialog', { name: '2031' })).toBeInTheDocument()
    for (let i = 0; i < 7; i++) await user.click(previous!)
    expect(screen.getByRole('dialog', { name: '2026' })).toBeInTheDocument()
    expect(previous).toHaveAttribute('aria-disabled', 'true')
    expect(next).toHaveAttribute('aria-disabled', 'false')
    expect(previous).toHaveFocus()
  })

  it('says where a line starts, that it has not, and that it is not on the chart', () => {
    const { svg } = show({ ...REAL, hidden: [2, FROM_TODAY_LINE] })
    press(svg, 1)
    open()
    expect(lines().get('Later')).toMatchObject({ hidden: true, text: 'Hidden on the chart starts Jul 2027' })
    expect(lines().get('Plan, from today')).toMatchObject({ hidden: true, text: 'Hidden on the chart starts Mar 2028' })
    expect(lines().get('Shorter')).toMatchObject({ hidden: false })
    step('Next')
    expect(lines().get('Later')!.text).toMatch(/^from Jul 2027 Hidden on the chart .* €$/)
    step('Next')
    expect(lines().get('Plan, from today')!.euros).not.toBeNull()
  })

  it('writes a figure in full, where the card shortens it', () => {
    const { svg } = show({ ...REAL, scenarios: [plan], noCheckin: true })
    press(svg, 30)
    open()
    const cents = projectNetWorth(scenarioToParams(plan, 0.02))[30]!.investedCents
    expect(lines().get('Plan')!.figure).toBe(formatCentsCompact(cents, EU_MONEY_FORMAT))
    expect(screen.getByRole('tooltip')).toHaveTextContent(formatMoneyShort(cents, EU_MONEY_FORMAT))
  })

  it('has the purchase of the year under the lines, for the lines on the chart', () => {
    const { svg } = show(REAL)
    press(svg, 8)
    open()
    expect(sheet()).toHaveTextContent(/down payment/i)
    for (let i = 0; i < 4; i++) step('Next')
    expect(sheet()).not.toHaveTextContent(/down payment/i)
  })

  it('leaves out the purchase of a hidden line', () => {
    const { svg } = show({ ...REAL, scenarios: [plan, bigHouse], hidden: [4] })
    press(svg, 2)
    open()
    expect(sheet()).not.toHaveTextContent(/down payment/i)
  })

  it('stays open on its year as a large phone turned on its side gets the wide layout', () => {
    show(REAL)
    open()
    step('Next')
    act(() => media.change(NARROW_MQ, false))
    expect(screen.queryByText('All figures')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '2047' })).toBeInTheDocument()
  })

  it('leaves the way the app’s sheets do, and takes no tap while it goes', () => {
    setMotionDisabledForTests(false)
    vi.useFakeTimers()
    try {
      show(REAL)
      open()
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }))
      expect(screen.getByRole('dialog', { hidden: true }).closest('[inert]')).not.toBeNull()
      act(() => void vi.advanceTimersByTime(400))
      expect(screen.queryByRole('dialog', { hidden: true })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a home bought on another day than the chart reads its years on', () => {
  // The chart starts in March 2025, so 2036 is read in March 2036, before both of these are bought.
  const first = other(6, 'First', { planStartDate: '2025-03-01', housePurchaseYear: null, horizonYears: 30 })
  const october = other(7, 'October', {
    planStartDate: '2026-10-15',
    housePurchaseYear: 10,
    startInvestedCents: 31_000_000,
  })
  const july = other(8, 'July', {
    planStartDate: '2028-07-01',
    housePurchaseYear: 8,
    monthlyContributionCents: 151_000,
  })
  const may = other(9, 'May', { planStartDate: '2025-05-20', housePurchaseYear: 4, startInvestedCents: 45_000_000 })
  const leap = other(10, 'Leap', { planStartDate: '2028-02-29', housePurchaseYear: 5, startInvestedCents: 52_000_000 })
  const DAYS = [first, october, july, may, leap]
  /** The open sheet's purchases: each one's heading and its amounts by name. */
  const purchases = () =>
    [...sheet().querySelectorAll('[class*="breakdownHeader"]')].map((header) => ({
      title: header.textContent,
      rows: new Map(
        [...header.parentElement!.querySelectorAll('li')].map((li) => [
          li.children[0]!.textContent,
          li.children[1]!.textContent,
        ]),
      ),
    }))

  it.each([{ nominal: false }, { nominal: true }])(
    'says the month of each purchase wherever it is, and has it in the year it is made in, nominal $nominal',
    ({ nominal }) => {
      const { svg } = show({ rate: 0.03, nominal, scenarios: DAYS, noCheckin: true })
      press(svg, 0)
      open()
      const found = new Map<string, string[]>()
      for (let year = 2025; year <= 2038; year++) {
        expect(sheet()).toHaveAccessibleName(String(year))
        expect(sheet()).toHaveTextContent(`Invested portfolio in Mar ${year}, in `)
        for (const { title } of purchases()) found.set(title, [...(found.get(title) ?? []), String(year)])
        step('Next')
      }
      expect(Object.fromEntries(found)).toEqual({
        // Nearest to March 2037, where the line has first dropped, and made in 2036.
        'October, bought Oct 2036, in 2026 euros': ['2036', '2037'],
        'July, bought Jul 2036, in 2028 euros': ['2036'],
        'May, bought May 2029, in 2025 euros': ['2029'],
        'Leap, bought Feb 2033, in 2028 euros': ['2033'],
      })
    },
  )

  it('names its amounts by the purchase, in full, so none reads as the figure above it', () => {
    const { svg } = show({ rate: 0.02, nominal: false, scenarios: DAYS, noCheckin: true })
    press(svg, 11)
    open()
    const params = scenarioToParams(october, 0.02)
    const [before, after] = [9, 10].map((year) => projectNetWorth(params)[year]!.investedCents)
    const { rows } = purchases().find(({ title }) => title.startsWith('October'))!
    expect([...rows.keys()]).toEqual([
      'A year earlier',
      'Return over the year',
      'Contributions',
      'Down payment + fees',
      'Left after buying',
      'Change over the year',
    ])
    expect(rows.get('A year earlier')).toBe(formatCentsCompact(before!, EU_MONEY_FORMAT))
    expect(rows.get('Left after buying')).toBe(formatCentsCompact(after!, EU_MONEY_FORMAT))
    // The line itself is read in March, before it buys, and in the year after once it has.
    const inMarch = lines().get('October')!.euros!
    step('Next')
    expect(lines().get('October')!.euros!).toBeLessThan(inMarch)
  })

  it('keeps the words of a plan year, and one amount for its end, where every plan starts on one day', () => {
    const { svg } = show({ ...REAL, scenarios: [plan, bigHouse], noCheckin: true })
    press(svg, 2)
    open()
    const [{ title, rows }] = purchases() as [ReturnType<typeof purchases>[number]]
    expect(title).toBe('Big house')
    expect(sheet()).toHaveTextContent('Invested portfolio, in 2026 euros')
    expect(rows.get('End invested')).toBe(lines().get('Big house')!.figure)
  })

  it('calls the plan being edited what its row calls it', () => {
    const { svg } = show({ ...REAL, scenarios: [bigHouse, plan], noCheckin: true })
    press(svg, 2)
    open()
    expect(purchases().map(({ title }) => title)).toEqual(['Big house'])
  })
})
