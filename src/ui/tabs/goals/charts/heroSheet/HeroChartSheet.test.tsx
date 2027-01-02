import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultMilestones } from '#src/engine/index.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeScenario } from '#src/testing/factories.ts'
import { axisFit, dippingPlan } from '#src/testing/chartAxisFit.ts'
import { setMotionDisabledForTests } from '#src/ui/hooks/motion.ts'
import { NARROW_MQ } from '#src/ui/tabs/goals/useGoalsNarrow.ts'
import { NetWorthChart } from '../NetWorthChart'
import { PHONE_MQ, SIDEWAYS_MQ } from '../sheetOrientation'

const milestones = defaultMilestones()
const draft = { ...makeScenario(), horizonYears: 30 }
const OPEN = { name: 'Open the chart full screen' }

/** A phone: touch, narrow, and (when held upright) the sheet turned. */
function phone({ upright = false, narrow = true } = {}) {
  return installFakeMatchMedia(
    (q) => q === PHONE_MQ || q === '(hover: none)' || (q === NARROW_MQ && narrow) || (q === SIDEWAYS_MQ && upright),
  )
}

function Hero({ onToggleVisible, ...rest }: Partial<Parameters<typeof NetWorthChart>[0]> = {}) {
  return (
    <NetWorthChart
      milestones={milestones}
      scenarios={[]}
      draft={draft}
      variant="hero"
      displaySwitch={<div role="group" aria-label="Display switch" />}
      {...(onToggleVisible ? { onToggleVisible } : {})}
      {...rest}
    />
  )
}

const dialog = () => screen.getByRole('dialog', { name: /full screen/ })
const chartIn = (root: HTMLElement) => root.querySelector('svg[role="img"]')!

beforeEach(() => {
  installFakeMatchMedia()
})

afterEach(() => {
  vi.useRealTimers()
  setMotionDisabledForTests(true)
  installFakeMatchMedia()
})

describe('the button that opens the hero chart full screen', () => {
  it('is on the card on a phone, held upright or on its side', () => {
    phone({ upright: true })
    const { unmount } = render(<Hero />)
    expect(screen.getByRole('button', OPEN)).toBeInTheDocument()
    unmount()

    phone({ narrow: false })
    render(<Hero />)
    expect(screen.getByRole('button', OPEN)).toBeInTheDocument()
  })

  it('is not there on a screen that is not a phone, or on a chart that is not the hero', () => {
    const { unmount } = render(<Hero />)
    expect(screen.queryByRole('button', OPEN)).not.toBeInTheDocument()
    unmount()

    phone()
    render(<Hero variant="default" />)
    expect(screen.queryByRole('button', OPEN)).not.toBeInTheDocument()
  })

  it('titles a wide hero, which has no button, as a phone\u2019s: what the chart is, then what the plan comes to', () => {
    render(<Hero />)
    expect(screen.getByText(/^Invested portfolio projection, in /)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/ reaches .+ invested in \d+ years?$/)
  })
})

describe('the full-screen hero chart', () => {
  it('names the euros the chart is in, in either mode, as the card does', async () => {
    phone()
    const dated = { ...draft, planStartDate: '2026-01-01' }
    const { unmount } = render(<Hero draft={dated} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(within(dialog()).getByText('in 2026 euros')).toBeInTheDocument()
    unmount()

    render(<Hero draft={dated} nominalMode />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(within(dialog()).getByText('in euros on your account in each year')).toBeInTheDocument()
  })

  it("opens as a dialog with the card's window buttons, the display switch, the chart and the readout", async () => {
    phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))

    const sheet = within(dialog())
    expect(sheet.getByRole('heading', { name: 'Invested portfolio projection' })).toBeInTheDocument()
    expect(sheet.getByRole('group', { name: 'Display switch' })).toBeInTheDocument()
    expect(sheet.getByRole('radio', { name: 'All' })).toBeInTheDocument()
    expect(chartIn(dialog())).toBeInTheDocument()
    expect(sheet.getByLabelText('Values for the year')).toBeInTheDocument()
  })

  it('shares its window buttons with the card, so closing it leaves the card as the sheet had it', async () => {
    phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    await userEvent.click(within(dialog()).getByRole('radio', { name: '5Y' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '5Y' })).toBeChecked()
  })

  it('gives focus back to the button that opened it', async () => {
    phone()
    render(<Hero />)
    const opener = screen.getByRole('button', OPEN)
    await userEvent.click(opener)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
    expect(opener).toHaveFocus()
  })

  it('closes when the screen stops being a phone', async () => {
    const media = phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(dialog()).toBeInTheDocument()

    act(() => media.change(PHONE_MQ, false))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('says how to use it until a year is chosen, and then which year it shows', async () => {
    phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(within(dialog()).getByText(/Touch the chart to read a year/)).toBeInTheDocument()

    fireEvent.keyDown(chartIn(dialog()), { key: 'End' })
    expect(within(dialog()).getByText('Year 30')).toBeInTheDocument()
  })

  it("opens on the last year the card had pointed at, though the tap that opens it clears the card's", async () => {
    phone()
    const { container } = render(<Hero />)
    fireEvent.keyDown(chartIn(container), { key: 'End' })
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(within(dialog()).getByText('Year 30')).toBeInTheDocument()
  })

  it('opens with no year when none had been pointed at', async () => {
    phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(within(dialog()).queryByText(/^Year \d+$/)).not.toBeInTheDocument()
  })

  it('closes on Escape, as every sheet does', async () => {
    phone()
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    fireEvent.keyDown(chartIn(dialog()), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the year when the chart loses focus or a row is tapped', async () => {
    phone()
    const onToggleVisible = vi.fn()
    const saved = makeScenario({ id: 7, name: 'Path B' })
    render(<Hero scenarios={[saved]} hiddenIds={new Set()} onToggleVisible={onToggleVisible} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    const chart = chartIn(dialog())

    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(within(dialog()).getByText('Year 1')).toBeInTheDocument()

    fireEvent.blur(chart)
    expect(within(dialog()).getByText('Year 1')).toBeInTheDocument()

    await userEvent.click(within(dialog()).getByRole('button', { name: /Hide Path B on chart/ }))
    expect(onToggleVisible).toHaveBeenCalledWith(7)
    expect(within(dialog()).getByText('Year 1')).toBeInTheDocument()
  })

  it('lays the readout out one row under another even where the page itself is not narrow', async () => {
    phone({ narrow: false })
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    const list = within(dialog()).getByLabelText('Values for the year').querySelector('ul')!
    expect(list.className).not.toContain('chips')
  })

  it('lists the purchase breakdown of a year in which a scenario buys, in the readout', async () => {
    phone()
    const buys = { ...draft, housePurchaseYear: 5 }
    render(<Hero draft={buys} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    const chart = chartIn(dialog())
    for (let i = 0; i < 6; i++) fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(within(dialog()).getByText('Year 5')).toBeInTheDocument()
    expect(within(dialog()).getByText('Down payment + fees')).toBeInTheDocument()
  })
})

describe('the full-screen hero chart drawn a quarter turn', () => {
  it("reads the year from the pointer's height, as the chart runs down the screen", async () => {
    phone({ upright: true })
    render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(dialog().className).toMatch(/sheetSideways/)

    const chart = chartIn(dialog())
    chart.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 360 }) as DOMRect
    Object.defineProperty(chart, 'viewBox', { value: { baseVal: { x: 0, y: 0, width: 360, height: 240 } } })
    Object.defineProperty(chart, 'clientWidth', { value: 360 })
    Object.defineProperty(chart, 'setPointerCapture', { value: vi.fn() })

    // The plot runs from 56 to 344 over thirty years, so 200 is the middle of it.
    fireEvent.pointerDown(chart, { clientX: 9999, clientY: 200, pointerId: 1, pointerType: 'touch' })
    expect(within(dialog()).getByText('Year 15')).toBeInTheDocument()
    fireEvent.pointerMove(chart, { clientX: 0, clientY: 344, pointerId: 1, pointerType: 'touch' })
    expect(within(dialog()).getByText('Year 30')).toBeInTheDocument()
  })
})

describe('what a screen reader is told', () => {
  it('stays quiet as the sheet opens, and says the year and its values once a year settles', () => {
    phone()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    render(<Hero />)
    fireEvent.click(screen.getByRole('button', OPEN))
    const status = () => within(dialog()).getByRole('status')
    expect(status()).toBeEmptyDOMElement()

    const chart = chartIn(dialog())
    fireEvent.keyDown(chart, { key: 'End' })
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    act(() => void vi.advanceTimersByTime(499))
    expect(status()).toBeEmptyDOMElement()
    act(() => void vi.advanceTimersByTime(1))
    expect(status().textContent).toMatch(/^Year 29\. /)
  })
})

describe('the readout floated over the chart', () => {
  const FLOAT = { name: 'Float the values over the chart' }
  const DOCK = { name: 'Put the values back beside the chart' }
  const GRIP = { name: /Move the values/ }
  const rail = () => within(dialog()).queryByRole('complementary', { name: 'Values for the year' })
  const card = () => within(dialog()).queryByRole('group', { name: 'Values for the year' })

  afterEach(() => vi.restoreAllMocks())

  async function open() {
    phone()
    const view = render(<Hero />)
    await userEvent.click(screen.getByRole('button', OPEN))
    return view
  }

  it('starts docked, with a control that floats it', async () => {
    await open()
    expect(rail()).toBeInTheDocument()
    expect(card()).not.toBeInTheDocument()
    expect(within(dialog()).getByRole('button', FLOAT)).toBeInTheDocument()
  })

  it('takes the rail away and shows the same readout as a card, with the year it had and the focus on its grip', async () => {
    await open()
    fireEvent.keyDown(chartIn(dialog()), { key: 'End' })
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))

    expect(rail()).not.toBeInTheDocument()
    expect(within(card()!).getByText('Year 30')).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', GRIP)).toHaveFocus()
    // The chart is the same one, with the year still marked.
    expect(chartIn(dialog())).toBeInTheDocument()
  })

  it('keeps the year the chart has when the card is touched, and still follows the chart', async () => {
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })
    fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })
    expect(within(card()!).getByText('Year 1')).toBeInTheDocument()
    await userEvent.click(within(card()!).getByRole('button', DOCK))
    expect(within(rail()!).getByText('Year 1')).toBeInTheDocument()
  })

  it('goes back to the rail by its cross, with the focus on the control that floats it', async () => {
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    await userEvent.click(within(card()!).getByRole('button', DOCK))

    expect(card()).not.toBeInTheDocument()
    expect(rail()).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', FLOAT)).toHaveFocus()
  })

  it("does not take the focus when the sheet opens, which the sheet's own trap has", async () => {
    await open()
    expect(within(dialog()).getByRole('button', FLOAT)).not.toHaveFocus()
  })

  it('closes the whole sheet on Escape, floated or not', async () => {
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens docked every time, whatever it was left as', async () => {
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', OPEN))
    expect(rail()).toBeInTheDocument()
    expect(card()).not.toBeInTheDocument()
  })

  it('keeps one live region for the readout through every change of place', async () => {
    await open()
    const status = within(dialog()).getByRole('status')
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    expect(within(dialog()).getByRole('status')).toBe(status)
    await userEvent.click(within(card()!).getByRole('button', DOCK))
    expect(within(dialog()).getByRole('status')).toBe(status)
  })

  it('puts the card where it was left when it is floated again, and not in the corner it began in', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(700)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    const place = () => (card()!.parentElement as HTMLElement).style.transform
    expect(place()).toBe('translate3d(500px, 220px, 0)')

    fireEvent.keyDown(within(dialog()).getByRole('button', GRIP), { key: 'ArrowLeft', shiftKey: true })
    expect(place()).toBe('translate3d(436px, 220px, 0)')

    await userEvent.click(within(card()!).getByRole('button', DOCK))
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    expect(place()).toBe('translate3d(436px, 220px, 0)')
  })

  it('stays for its exit, where it was and out of reach, while the rail is already back', () => {
    phone()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    setMotionDisabledForTests(false)
    render(<Hero />)
    fireEvent.click(screen.getByRole('button', OPEN))
    fireEvent.click(within(dialog()).getByRole('button', FLOAT))
    fireEvent.click(within(card()!).getByRole('button', DOCK))

    expect(rail()).toBeInTheDocument()
    expect(card()).toBeInTheDocument()
    expect(card()!.parentElement).toHaveAttribute('inert')
    act(() => void vi.advanceTimersByTime(90))
    expect(card()).not.toBeInTheDocument()
  })

  it('has a corner that resizes it, and keeps the size it was given through docking and floating again', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(700)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    await open()
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    const scaleOf = () => (card()!.querySelector('[class*="floatContent"]') as HTMLElement).style.transform
    expect(scaleOf()).toBe('scale(1)')

    fireEvent.keyDown(within(card()!).getByRole('button', { name: /Resize the values/ }), { key: 'ArrowUp' })
    expect(scaleOf()).toBe('scale(1.1)')

    await userEvent.click(within(card()!).getByRole('button', DOCK))
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    expect(scaleOf()).toBe('scale(1.1)')
  })

  it("shows a purchase year's breakdown in a column beside the rows", async () => {
    phone()
    render(<Hero draft={{ ...draft, housePurchaseYear: 5 }} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    for (let i = 0; i < 6; i++) fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })

    const breakdown = within(card()!).getByText('Down payment + fees')
    expect(breakdown.closest('[class*="besideExtras"]')).not.toBeNull()
    expect(within(card()!).getByText('Year 5').closest('[class*="besideMain"]')).not.toBeNull()
  })

  it.each([
    { name: 'the year before a purchase', presses: 5, year: 'Year 4', scrolls: false },
    { name: 'the year of a purchase', presses: 6, year: 'Year 5', scrolls: true },
    { name: 'the year after a purchase', presses: 7, year: 'Year 6', scrolls: false },
  ])('scrolls and can take the focus only in a year with a purchase: $name', async ({ presses, year, scrolls }) => {
    phone()
    render(<Hero draft={{ ...draft, housePurchaseYear: 5 }} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    for (let i = 0; i < presses; i++) fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })

    expect(within(card()!).getByText(year)).toBeInTheDocument()
    expect(card()!.parentElement!.hasAttribute('data-scrolls')).toBe(scrolls)
    expect(card()!.querySelector('[class*="floatViewport"]')!.hasAttribute('tabindex')).toBe(scrolls)
    expect(within(card()!).queryAllByRole('region', { name: 'Values and purchases' })).toHaveLength(Number(scrolls))
  })

  it('reads a new year from its first line, and stays where it is in the same one', async () => {
    phone()
    const plan = { ...draft, housePurchaseYear: 5 }
    const { rerender } = render(<Hero draft={plan} />)
    await userEvent.click(screen.getByRole('button', OPEN))
    await userEvent.click(within(dialog()).getByRole('button', FLOAT))
    for (let i = 0; i < 6; i++) fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })
    const view = card()!.querySelector('[class*="floatViewport"]')!
    view.scrollTop = 60

    rerender(<Hero draft={{ ...plan }} />)
    expect(view.scrollTop).toBe(60)
    fireEvent.keyDown(chartIn(dialog()), { key: 'ArrowRight' })
    expect(view.scrollTop).toBe(0)
  })
})

describe('the full-screen chart\u2019s axis', () => {
  it('tops out at a labelled gridline, with every line at or under it, as the card does', () => {
    phone({ upright: true })
    render(<Hero />)
    fireEvent.click(screen.getByRole('button', OPEN))
    const svg = within(screen.getByRole('dialog')).getAllByRole('img')[0]!
    const grid = [...svg.querySelectorAll('line[class*="gridLine"]')].map((l) => Number(l.getAttribute('y1')))
    const plotTop = Number(svg.querySelector('clipPath rect')!.getAttribute('y'))
    const points = [...svg.querySelectorAll('path[fill="none"]')]
      .filter((p) => !p.closest('[clip-path]'))
      .flatMap((p) =>
        [...(p.getAttribute('d') ?? '').matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => Number(m[2])),
      )
    expect(Math.min(...grid)).toBeCloseTo(plotTop, 0)
    expect(points.length).toBeGreaterThan(0)
    for (const y of points) expect(y).toBeGreaterThanOrEqual(Math.min(...grid) - 0.5)
  })

  it.each([1, 2_000_000, 180_000_000, 400_000_000])(
    'runs under zero only as far as a plan %i cents under zero needs, with its labels clear',
    (dip) => {
      phone({ upright: true })
      const plan = makeScenario({ id: 4, name: 'Plan', planStartDate: '2026-01-01', horizonYears: 30 })
      render(<Hero scenarios={[plan, dippingPlan(dip, { id: 5 })]} draft={plan} activeId={plan.id} />)
      fireEvent.click(screen.getByRole('button', OPEN))
      for (const label of ['5Y', '10Y', '20Y', 'All']) {
        const radio = within(dialog()).queryByRole('radio', { name: label })
        if (radio) fireEvent.click(radio)
        const fit = axisFit(within(dialog()).getAllByRole('img')[0]!)
        expect(fit.empty, label).toBeLessThan(1 / 3)
        expect(fit.below, label).toBeLessThanOrEqual(0.5)
        expect(new Set(fit.labels).size, label).toBe(fit.labels.length)
        expect(fit.closest, label).toBeGreaterThanOrEqual(12)
      }
    },
  )
})
