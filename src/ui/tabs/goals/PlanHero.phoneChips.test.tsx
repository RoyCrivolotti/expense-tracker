import { fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeDataset, makeScenario } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { PlanHero } from './PlanHero'
import { NARROW_MQ } from './useGoalsNarrow'
import { useScenarioEditor, type ScenarioEditor } from './useScenarioEditor'

afterEach(() => installFakeMatchMedia())

const display = {
  mode: 'purchasing-power' as const,
  onModeChange: vi.fn(),
  assumedInflation: 0.02,
  preview: null,
  onPreview: vi.fn(),
  onOpenSetting: undefined,
}

function renderHero(
  scenarios: GoalScenario[],
  {
    phone = true,
    canSave = true,
    open = 0,
    change = (editor: ScenarioEditor) => editor,
  }: { phone?: boolean; canSave?: boolean; open?: number; change?: (editor: ScenarioEditor) => ScenarioEditor } = {},
) {
  installFakeMatchMedia((q) => phone && q === NARROW_MQ)
  const dataset = makeDataset({ goalScenarios: scenarios })
  const { result } = renderHook(() => useScenarioEditor(dataset, makeActions(), open))
  const onSelectScenario = vi.fn()
  const onToggleVisible = vi.fn()
  const editor = change({ ...result.current, onSelectScenario, onToggleVisible })
  const view = render(
    <PlanHero
      scenarios={scenarios}
      editor={editor}
      milestones={[]}
      checkins={[]}
      accounts={[]}
      fromToday={null}
      display={display}
      canSave={canSave}
    />,
  )
  return { ...view, onSelectScenario, onToggleVisible }
}

const plan = makeScenario({ id: 1, name: 'Path A: Invest only', sortOrder: 0, isActive: true })
const house = makeScenario({
  id: 2,
  name: 'Path B: House now',
  sortOrder: 1,
  color: '#10b981',
  housePurchaseYear: 2,
  startInvestedCents: 200_000_000,
})
const later = makeScenario({ id: 3, name: 'Path C: Buy in year 5', sortOrder: 2, color: '#f59e0b' })

describe('a phone\u2019s scenario chips', () => {
  const row = () => screen.getByRole('tablist', { name: 'Scenarios' })
  const chips = () => within(row()).getAllByRole('tab')

  it('sit in the chart\u2019s card between its title and the chart, one for each scenario', () => {
    const { container } = renderHero([plan, house, later])
    const title = screen.getByRole('heading', { level: 3 })
    const svg = container.querySelector('svg[role="img"]')!
    expect(title.compareDocumentPosition(row()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row().compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(row().closest('[class*="chartCard"]')).toBe(svg.closest('[class*="chartCard"]'))
    expect(chips().map((c) => c.textContent)).toEqual([
      expect.stringContaining('Path A: Invest only'),
      expect.stringContaining('Path B: House now'),
      expect.stringContaining('Path C: Buy in year 5'),
    ])
  })

  it('open a scenario when pressed, as on a wide screen, and have no eye: a phone hides a line from its Scenarios list', () => {
    const { onSelectScenario, onToggleVisible } = renderHero([plan, house, later])
    fireEvent.click(chips()[1]!)
    expect(onSelectScenario).toHaveBeenCalledWith(house)
    expect(screen.queryByRole('button', { name: /on chart$/ })).not.toBeInTheDocument()
    expect(onToggleVisible).not.toHaveBeenCalled()
  })

  it('carry where each line ends, and keep it while a year is read: the list under the chart reads that instead', () => {
    const { container } = renderHero([plan, house, later])
    const svg = container.querySelector('svg[role="img"]')!
    const resting = chips().map((chip) => chip.textContent)
    for (const chip of chips()) expect(chip.textContent).toMatch(/\d/)
    // Until a year is read, the names are in the chips only, and the line under the chart says how to read one.
    expect(screen.getAllByText('Path B: House now')).toHaveLength(1)
    expect(
      screen.getByText(
        'Tap or hover the chart to compare values by year. The values in the chips above are for the last year.',
      ),
    ).toBeInTheDocument()
    fireEvent.keyDown(svg, { key: 'Home' })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(chips().map((chip) => chip.textContent)).toEqual(resting)
    expect(screen.getByText('Year 1', { selector: 'p' })).toBeInTheDocument()
    const list = screen.getByText('Year 1', { selector: 'p' }).closest('[class*="readStack"]')!
    expect(within(list as HTMLElement).getByText('Path B: House now')).toBeInTheDocument()
    expect(within(list as HTMLElement).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByText(/Tap or hover the chart/)).not.toBeInTheDocument()
  })

  it('keep the year read after the finger lifts, and let go of it with Clear or Escape', () => {
    const { container } = renderHero([plan, house, later])
    const svg = container.querySelector('svg[role="img"]')!
    fireEvent.keyDown(svg, { key: 'End' })
    fireEvent.pointerUp(svg)
    expect(screen.getByText(/^Year \d+$/, { selector: 'p' })).toBeInTheDocument()
    const clear = screen.getByRole('button', { name: /^Clear Year \d+$/ })
    // Leaving the chart by keyboard already lets go of the year, so Clear is for a finger, out of the Tab order.
    expect(clear).toHaveAttribute('tabindex', '-1')
    fireEvent.click(clear)
    expect(screen.queryByText(/^Year \d+$/, { selector: 'p' })).not.toBeInTheDocument()
    expect(screen.getByText(/^Tap or hover the chart/)).toBeInTheDocument()
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(screen.getByText('Year 0', { selector: 'p' })).toBeInTheDocument()
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(screen.queryByText('Year 0', { selector: 'p' })).not.toBeInTheDocument()
  })

  it('still show a purchase year\u2019s breakdown under the chart on a phone, where a wide screen floats it', () => {
    const { container } = renderHero([house, plan])
    const svg = container.querySelector('svg[role="img"]')!
    expect(screen.queryByText('Down payment + fees')).not.toBeInTheDocument()
    fireEvent.keyDown(svg, { key: 'Home' })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(screen.getByText('Down payment + fees')).toBeInTheDocument()
  })

  it('say Edited on the open chip only where the session can save', () => {
    const edited = (canSave: boolean) => {
      const view = renderHero([plan, house], { canSave, change: (editor) => ({ ...editor, dirty: true }) })
      const said = within(row()).queryAllByText('Edited').length
      view.unmount()
      return said
    }
    expect(edited(true)).toBeGreaterThan(0)
    expect(edited(false)).toBe(0)
  })

  it('bring the open scenario\u2019s chip into the row when it is past the edge, without moving the page', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo')
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelector('[aria-selected]') ? 600 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(150)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1200)
    renderHero([plan, house, later], { open: 2 })
    expect(row().scrollLeft).toBe(600)
    expect(scrollTo).not.toHaveBeenCalled()
    // Chips both before and after what shows, so both ends fade.
    expect(row().dataset.more).toBe('both')
    vi.restoreAllMocks()
  })

  it('are not in the card on a wide screen, whose chips are above it', () => {
    renderHero([plan, house, later], { phone: false })
    expect(screen.queryByRole('tablist', { name: 'Scenarios' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Path B: House now').length).toBeGreaterThan(0)
  })
})
