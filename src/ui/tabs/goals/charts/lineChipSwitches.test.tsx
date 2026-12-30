import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { planFromToday } from '#src/engine/index.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { SAMPLE_INFLATION, SAMPLE_MILESTONES, samplePlan } from '#src/testing/samplePlan.ts'
import { AssumedInflationContext } from '#src/ui/hooks/assumedInflationContext.ts'
import { useHiddenLines } from '../useHiddenLines'
import { NARROW_MQ } from '../useGoalsNarrow'
import { NetWorthChart } from './NetWorthChart'

const plan = samplePlan({
  id: 1,
  name: 'Plan',
  isActive: true,
  lifeEvents: [{ year: 4, label: 'Car', amountCents: -2_000_000 }],
})
const rent = samplePlan({ id: 2, name: 'Rent', sortOrder: 1, isActive: false, housePurchaseYear: null })
const tall = samplePlan({ id: 3, name: 'Tall', sortOrder: 2, isActive: false, startInvestedCents: 90_000_000 })
/** Ends first of all, so it alone sets the year the figures share. */
const short = samplePlan({ id: 4, name: 'Short', sortOrder: 3, isActive: false, horizonYears: 12 })
const later = samplePlan({ id: 5, name: 'Later', sortOrder: 4, isActive: false, planStartDate: '2027-07-01' })
const ALL = [plan, rent, tall, short, later]
const fromToday = planFromToday(plan, { investedCents: 6_500_000, date: '2027-03-01' }, SAMPLE_INFLATION)

/** The chart with the page's own hidden set behind it. */
function Page({ edited = false }: { edited?: boolean }) {
  const [draft, setDraft] = useState(edited ? { ...plan, horizonYears: 9 } : plan)
  const dirty = draft !== plan
  const { hiddenIds, onToggleVisible } = useHiddenLines(ALL, plan, dirty)
  return (
    <AssumedInflationContext.Provider value={SAMPLE_INFLATION}>
      <button type="button" onClick={() => setDraft({ ...plan, monthlyContributionCents: 120_000 })}>
        Edit
      </button>
      <button type="button" onClick={() => setDraft(plan)}>
        Discard
      </button>
      <NetWorthChart
        milestones={SAMPLE_MILESTONES}
        scenarios={ALL}
        draft={draft}
        activeId={plan.id}
        dirty={dirty}
        variant="hero"
        hiddenIds={hiddenIds}
        onToggleVisible={onToggleVisible}
        fromToday={fromToday}
      />
    </AssumedInflationContext.Provider>
  )
}

let io: ReturnType<typeof installFakeIntersectionObserver>
beforeEach(() => {
  installFakeMatchMedia((q) => q === NARROW_MQ)
  io = installFakeIntersectionObserver()
})
afterEach(() => installFakeMatchMedia())

const grid = () => document.querySelector<HTMLElement>('[data-line-chips]')!
const chip = (name: string | RegExp) =>
  within(grid()).getByRole('switch', { name: typeof name === 'string' ? new RegExp(`^${name} ([\\d-]|Hidden)`) : name })
const names = () =>
  within(grid())
    .getAllByRole('switch')
    .map((c) => c.querySelector('[class*="name"]')!.textContent)
const chart = () => document.querySelector<SVGSVGElement>('svg[role="img"]')!
const listRow = (name: string) => screen.getByRole('button', { name: new RegExp(`^(Show|Hide) ${name} on chart$`) })
/** The row of a line that only its chip can hide on a phone. */
const plainRow = (name: string) => screen.getByText(name, { selector: 'li > span' }).closest('li')!
const lineCount = () =>
  [...chart().querySelectorAll('path')].filter((p) => p.getAttribute('fill') === 'none' || p.getAttribute('stroke'))
    .length
const axisText = () => [...chart().querySelectorAll('text')].map((t) => t.textContent).join('|')
const titleText = () => screen.getByRole('heading', { level: 3 }).textContent
const user = userEvent.setup()

function press(year: number) {
  fireEvent.keyDown(chart(), { key: 'Home' })
  for (let i = 0; i < year; i++) fireEvent.keyDown(chart(), { key: 'ArrowRight' })
}

describe('the chips above a phone’s plan chart', () => {
  it('has one for every line drawn, from today included, in the order of the list', () => {
    render(<Page />)
    expect(names()).toEqual(['Rent', 'Tall', 'Short', 'Later', 'Plan', 'Plan, from today'])
    for (const c of within(grid()).getAllByRole('switch')) {
      expect(c).toBeChecked()
      expect(c).toHaveTextContent(/\d €/)
    }
  })

  it('names the saved plan and the one being edited apart, each with a chip', () => {
    render(<Page edited />)
    expect(names()).toEqual(expect.arrayContaining(['Plan', 'Plan (editing)']))
  })

  it('is not drawn on a wide screen, whose own chips are above it', () => {
    installFakeMatchMedia()
    render(<Page />)
    expect(grid()).toBeNull()
  })

  it('stays as it is while a year is pressed', () => {
    render(<Page />)
    const atRest = grid().parentElement!.innerHTML
    for (const year of [0, 7, 31]) {
      press(year)
      expect(grid().parentElement!.innerHTML).toBe(atRest)
    }
  })

  it('hides and shows a line with one tap, in the list under the chart too', async () => {
    render(<Page />)
    const before = lineCount()
    await user.click(chip('Rent'))
    expect(chip('Rent')).not.toBeChecked()
    expect(chip('Rent')).toHaveTextContent('Rent Hidden')
    expect(lineCount()).toBeLessThan(before)
    expect(listRow('Rent')).toHaveAttribute('aria-pressed', 'false')
    await user.click(listRow('Rent'))
    expect(chip('Rent')).toBeChecked()
    expect(lineCount()).toBe(before)
  })

  it('keeps every chip in its place, and the year they share, whichever is hidden', async () => {
    render(<Page />)
    const order = names()
    const caption = grid().previousElementSibling!.textContent
    expect(caption).toBe('In 2038. Tap a line to hide or show it.')
    const figures = () =>
      new Map(
        within(grid())
          .getAllByRole('switch')
          .map((c, i) => [i, c.textContent]),
      )
    const before = figures()
    for (const [i, name] of order.entries()) {
      await user.click(within(grid()).getAllByRole('switch')[i]!)
      expect(names()).toEqual(order)
      expect(grid().previousElementSibling!.textContent).toBe(caption)
      const now = figures()
      for (const [j, text] of before) if (j !== i) expect(now.get(j)).toBe(text)
      expect(now.get(i)).toBe(`${name} Hidden`)
      await user.click(within(grid()).getAllByRole('switch')[i]!)
    }
  })

  it('keeps the shared year with the line being edited hidden, when that line ends before the rest', async () => {
    render(<Page edited />)
    const caption = () => grid().previousElementSibling!.textContent
    expect(caption()).toMatch(/^In 2035\./)
    await user.click(chip(/^Plan \(editing\) /))
    expect(caption()).toMatch(/^In 2035\./)
  })
})

describe('the plan itself hidden', () => {
  it('goes from the chart with its band and its events, and the title, the card and the list say the same', async () => {
    render(<Page />)
    expect(titleText()).toMatch(/^Plan reaches/)
    const band = () => chart().querySelector('path[aria-hidden][style*="fill"]')
    expect(band()).not.toBeNull()
    expect(document.body).toHaveTextContent('Car (year 4)')
    await user.click(chip('Plan'))
    expect(titleText()).toBe('Plan is hidden on the chart')
    expect(band()).toBeNull()
    expect(document.body).not.toHaveTextContent('Car (year 4)')
    expect(plainRow('Plan (editing)')).toHaveTextContent('Plan (editing)hidden')

    chart().parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    press(10)
    act(() => io.emit(0.5))
    const card = screen.getByRole('tooltip')
    expect(within(card).queryByText('Plan (editing)')).not.toBeInTheDocument()
    expect(within(card).getByText('Rent')).toBeInTheDocument()
    expect(within(card).getByText('Plan, from today')).toBeInTheDocument()

    await user.click(chip('Plan'))
    expect(titleText()).toMatch(/^Plan reaches/)
  })

  it('leaves the plan from today, which has a switch of its own', async () => {
    render(<Page />)
    await user.click(chip('Plan, from today'))
    expect(chip('Plan')).toBeChecked()
    expect(chip('Plan, from today')).not.toBeChecked()
    expect([...chart().querySelectorAll('path')].filter((p) => p.getAttribute('stroke-dasharray') === '2 4')).toEqual(
      [],
    )
    expect(plainRow('Plan, from today')).toHaveTextContent('Plan, from todayhidden')
  })

  it('is drawn again once it is edited, with a chip each for the saved line and the edited one', async () => {
    render(<Page />)
    await user.click(chip('Plan'))
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(chip(/^Plan \(editing\) /)).toBeChecked()
    expect(chip('Plan')).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(chip('Plan')).toBeChecked()
  })
})

describe('the rows of the open plan and the plan from today, under the chart', () => {
  const buttons = () =>
    screen.getAllByRole('button', { name: / on chart$/ }).map((b) => b.getAttribute('aria-label')!.slice(5, -9))

  it('are no buttons on a phone, where they have no room for a finger and their chips hide them', () => {
    render(<Page />)
    expect(buttons()).toEqual(['Rent', 'Tall', 'Short', 'Later'])
    expect(plainRow('Plan (editing)')).not.toHaveTextContent('hidden')
  })

  it('are buttons on a wide screen, so a line hidden on an upright tablet can be brought back once it is turned', async () => {
    installFakeMatchMedia()
    render(<Page />)
    expect(buttons()).toEqual(['Rent', 'Tall', 'Short', 'Later', 'Plan (editing)', 'Plan, from today'])
    await user.click(listRow('Plan, from today'))
    expect(listRow('Plan, from today')).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('all lines hidden but one, and all of them', () => {
  it('fits the axis to the line left', async () => {
    render(<Page />)
    const before = axisText()
    for (const name of names()) if (name !== 'Short') await user.click(chip(name))
    expect(axisText()).not.toBe(before)
    expect(chip('Short')).toBeChecked()
    expect(chip('Short')).toHaveTextContent(/\d €/)
  })

  it('says every line is hidden, and one tap brings one back', async () => {
    render(<Page />)
    for (const name of names()) await user.click(chip(name))
    expect(screen.getByText('Every line is hidden. Tap one to show it.')).toBeInTheDocument()
    chart().parentElement!.getBoundingClientRect = () => ({ top: 600, bottom: 700, height: 100 }) as DOMRect
    press(5)
    act(() => io.emit(0.5))
    // No card with only a year in it, and nothing read out.
    expect(screen.queryByRole('tooltip')).toBeNull()
    for (const status of screen.queryAllByRole('status')) expect(status).toBeEmptyDOMElement()
    await user.click(chip('Tall'))
    expect(chip('Tall')).toBeChecked()
    expect(screen.getByText('In 2038. Tap a line to hide or show it.')).toBeInTheDocument()
  })
})
