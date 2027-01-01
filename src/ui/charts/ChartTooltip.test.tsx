import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChartTooltip } from './ChartTooltip'
import chartStyles from './charts.module.css'
import { installFakeBars } from '#src/testing/fakeBars.ts'
import { installFakeIntersectionObserver } from '#src/testing/fakeIntersectionObserver.ts'

let docked = false

beforeAll(() => {
  // The docked tooltip reads a media query; jsdom has no matchMedia.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: docked,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  })
})

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The bars' probes are 60px; the chart is where the test puts it, and the panel is `panelHeight` tall. */
function scene(
  top: number,
  bottom: number,
  panelHeight = 100,
) {
  const chart = document.createElement('div')
  const move = (
    t: number,
    b: number,
  ) => {
    chart.getBoundingClientRect = () => ({ top: t, bottom: b, height: b - t }) as DOMRect
  }
  move(top, bottom)
  installFakeBars()
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(panelHeight)
  return { ref: { current: chart }, move }
}

const scrolled = () => {
  act(() => {
    window.dispatchEvent(new Event('scroll'))
  })
  act(() => {
    vi.advanceTimersByTime(20)
  })
}

describe('ChartTooltip on a phone', () => {
  it('opens on the side of its chart with more room, and scrolls nothing', () => {
    docked = true
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const lines = [{ label: 'Plan', value: '1k €' }]
    const low = scene(window.innerHeight - 300, window.innerHeight - 70)
    const { unmount } = render(<ChartTooltip title="Year 5" lines={lines} anchor={null} chart={low.ref} />)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 5')
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    unmount()
    const high = scene(80, 310)
    render(<ChartTooltip title="Year 5" lines={lines} anchor={null} chart={high.ref} />)
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
    // It is laid over the page, so nothing needs to move for it to be seen.
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('is never moved off its chart by an offset: it sits on the chart edge and moves with it', () => {
    docked = true
    const s = scene(window.innerHeight - 300, window.innerHeight - 70)
    render(<ChartTooltip title="Year 1" lines={[]} anchor={{ x: 1, y: 1 }} chart={s.ref} />)
    const panel = screen.getByRole('tooltip')
    expect(panel.style.transform).toBe('')
    // The page scrolls, and the chart is where it was and then nowhere near the header or tab bar:
    // the panel is not slid, pinned or measured into another place.
    s.move(window.innerHeight - 400, window.innerHeight - 170)
    scrolled()
    expect(screen.getByRole('tooltip')).toBe(panel)
    expect(panel.style.transform).toBe('')
    expect(panel).toHaveClass(chartStyles.tooltipAbove!)
  })

  it('changes side as the page scrolls under it, once the side it is on runs out of room', () => {
    docked = true
    const s = scene(window.innerHeight - 300, window.innerHeight - 70)
    render(<ChartTooltip title="Year 1" lines={[]} anchor={null} chart={s.ref} />)
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    // The chart scrolled up the screen: the panel (100px) would be under the header.
    s.move(80, 310)
    scrolled()
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
  })

  it('is not shown while its chart is mostly off screen, and comes back with it', () => {
    docked = true
    const io = installFakeIntersectionObserver()
    // Below the fold when the tooltip is first drawn: measured at once, not shown.
    const s = scene(window.innerHeight + 100, window.innerHeight + 330)
    render(<ChartTooltip title="Year 1" lines={[]} anchor={null} chart={s.ref} />)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    s.move(window.innerHeight - 300, window.innerHeight - 70)
    act(() => io.emit(0.8))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    // The chart scrolled away: the panel would hang over whatever is there now.
    act(() => io.emit(0.1, 0))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // Back: chosen afresh, for where the chart is now.
    s.move(80, 310)
    act(() => io.emit(0.8, 0))
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
  })

  it('opens above and is always shown when it has no chart to follow', () => {
    docked = true
    render(<ChartTooltip title="Year 5" lines={[]} anchor={null} />)
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
  })

  it('draws an ordinary panel at its natural height, with taps passing through, while it fits', () => {
    docked = true
    const s = scene(window.innerHeight - 300, window.innerHeight - 70, 100)
    render(<ChartTooltip title="Year 1" lines={[]} anchor={null} chart={s.ref} />)
    const panel = screen.getByRole('tooltip')
    expect(panel).not.toHaveClass(chartStyles.tooltipScrollable!)
    expect(panel.style.maxHeight).toBe('')
  })

  it('scrolls its own rows, and stops passing taps through, once it no longer fits either side', () => {
    docked = true
    // Little room on either side, and a panel far taller than either has to give it.
    const s = scene(window.innerHeight / 2 - 40, window.innerHeight / 2 + 40, 900)
    render(<ChartTooltip title="Year 1" lines={[]} anchor={null} chart={s.ref} />)
    const panel = screen.getByRole('tooltip')
    expect(panel).toHaveClass(chartStyles.tooltipScrollable!)
    expect(panel.style.maxHeight).not.toBe('')
  })

  describe("with dockBelow 'never', for a chart whose list is in sight below it", () => {
    it('opens above where there is room, as with dockBelow false', () => {
      docked = true
      const low = scene(window.innerHeight - 300, window.innerHeight - 70)
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={low.ref} dockBelow="never" />)
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    })

    it('is laid out but not shown, nor read out, where it would go below, over the list', () => {
      docked = true
      const s = scene(50, 280)
      const { container } = render(
        <ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow="never" />,
      )
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      const panel = container.querySelector(`.${chartStyles.tooltipDocked}`)
      expect(panel).toHaveClass(chartStyles.tooltipBelow!, chartStyles.tooltipHeldBack!)
      // Out of the accessibility tree; out of the way of a tap is checked in a browser (verify:chart-tooltip).
      expect(panel).toHaveAttribute('aria-hidden', 'true')
      // Room above again: shown there.
      s.move(window.innerHeight - 300, window.innerHeight - 70)
      scrolled()
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    })
  })

  describe('with dockBelow false, for a chart with its own list below it, under the hand', () => {
    it('is not shown where the room on its side cannot hold its title and a row', () => {
      docked = true
      // 30px above the chart and less below: capped to 24px, under half the 60px floor.
      const s = scene(30, 760, 300)
      const { container } = render(
        <ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow={false} />,
      )
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      expect(container.querySelector(`.${chartStyles.tooltipDocked}`)).toHaveClass(chartStyles.tooltipHeldBack!)
    })

    it('keeps to the screen above a chart near the top of a short screen, under the least it is shrunk to', () => {
      docked = true
      // 50px above the chart, header included, and less still below it: kept above, capped to 44px, not the 60px floor.
      const s = scene(50, 760, 300)
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow={false} />)
      const panel = screen.getByRole('tooltip')
      expect(panel).toHaveClass(chartStyles.tooltipAbove!)
      expect(panel.style.maxHeight).toBe('44px')
    })

    it('opens above a chart with room there', () => {
      docked = true
      const low = scene(window.innerHeight - 300, window.innerHeight - 70)
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={low.ref} dockBelow={false} />)
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
      expect(screen.getByRole('tooltip')).not.toHaveClass(chartStyles.tooltipScrollable!)
    })

    it('stays above and scrolls its rows where it does not fit there, though below has more room', () => {
      docked = true
      // 200px above the chart, header included, 278px below it, and a 300px panel: without dockBelow it goes below.
      const s = scene(200, 430, 300)
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow={false} />)
      const panel = screen.getByRole('tooltip')
      expect(panel).toHaveClass(chartStyles.tooltipAbove!, chartStyles.tooltipScrollable!)
      expect(panel.style.maxHeight).toBe('194px')
    })

    it('takes the header’s room too, drawn over the header, where it would not fit under it', () => {
      docked = true
      // 130px above the chart, 70px of it under the 60px header: a 100px panel fits only with the header's room.
      const s = scene(130, 360, 100)
      const { unmount } = render(
        <ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow={false} />,
      )
      const panel = screen.getByRole('tooltip')
      expect(panel).toHaveClass(chartStyles.tooltipAbove!, chartStyles.tooltipOverHeader!)
      expect(panel).not.toHaveClass(chartStyles.tooltipScrollable!)
      unmount()
      // A panel free to choose keeps under the header, and goes where there is room.
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} />)
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
      expect(screen.getByRole('tooltip')).not.toHaveClass(chartStyles.tooltipOverHeader!)
    })

    it('goes below, shown, only where not even a short panel fits above, and comes back above with room', () => {
      docked = true
      // 50px above the chart, header included: less than the least a panel is shrunk to (60px here).
      const s = scene(50, 280)
      render(<ChartTooltip title="Year 5" lines={[]} anchor={null} chart={s.ref} dockBelow={false} />)
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipBelow!)
      s.move(window.innerHeight - 300, window.innerHeight - 70)
      scrolled()
      expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipAbove!)
    })
  })
})

describe('ChartTooltip on a wide screen', () => {
  it('floats beside the anchor, and scrolls nothing', () => {
    docked = false
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(<ChartTooltip title="Year 5" lines={[]} anchor={{ x: 10, y: 10 }} />)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 5')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('observes nothing, since the floating tooltip is not tied to the page', () => {
    docked = false
    const io = installFakeIntersectionObserver()
    const s = scene(80, 310)
    render(<ChartTooltip title="Year 5" lines={[]} anchor={{ x: 10, y: 10 }} chart={s.ref} />)
    expect(io.live()).toHaveLength(0)
  })
})

describe('a line that has ended', () => {
  const lines = (
    a: string | undefined,
    b: string | undefined,
  ) => [
    { label: 'First', value: '1,2M €', color: '#111111', endedIn: a },
    { label: 'Second', value: '900k €', color: '#222222', endedIn: b },
    { label: 'Third', value: '80k €', color: '#333333' },
  ]
  const row = (name: string) => screen.getByText(name).closest('li')!
  const ring = (name: string) =>
    row(name).querySelector(`.${chartStyles.tooltipValue} .${chartStyles.tooltipEndedRing}:first-child`)

  it('says the year once in the title where every ended line shares it, and rings their figures', () => {
    render(<ChartTooltip title="2060" lines={lines('2056', '2056')} anchor={{ x: 10, y: 10 }} />)
    const title = screen.getByRole('tooltip').querySelector('p')!
    expect(title).toHaveTextContent(/^2060 · ended 2056$/)
    expect(title.querySelector(`.${chartStyles.tooltipEndedRing}`)).not.toBeNull()
    expect(row('First')).toHaveTextContent(/^First1,2M €$/)
    expect(ring('First')).not.toBeNull()
    expect(ring('Second')).not.toBeNull()
    expect(ring('Third')).toBeNull()
  })

  it('says each year beside its figure where they differ, and nothing in the title', () => {
    render(<ChartTooltip title="2060" lines={lines('2040', '2056')} anchor={{ x: 10, y: 10 }} />)
    expect(screen.getByRole('tooltip').querySelector('p')).toHaveTextContent(/^2060$/)
    expect(row('First')).toHaveTextContent(/^First1,2M € \(ended 2040\)$/)
    expect(row('Second')).toHaveTextContent(/^Second900k € \(ended 2056\)$/)
    expect(row('Third')).toHaveTextContent(/^Third80k €$/)
  })

  // Where there is no room for both, the year goes under the figure (`.tooltipNoted`), so it is a part of its own with a
  // space before it to break at, and only the rows that say a year may take a second line.
  it('lets only a one-line row that says its own year put it under the figure', () => {
    const noted = () =>
      screen.getAllByRole('listitem').flatMap((li) => (li.matches(`.${chartStyles.tooltipNoted}`) ? [li] : []))
    const card = (
      oneLine: boolean,
      a: string,
    ) => <ChartTooltip title="2060" lines={lines(a, '2056')} anchor={{ x: 10, y: 10 }} oneLine={oneLine} />
    const { rerender } = render(card(true, '2040'))
    expect(noted()).toEqual([row('First'), row('Second')])
    const year = row('First').querySelector(`.${chartStyles.tooltipEnded}`)!
    expect(year.textContent).toBe('(ended 2040)')
    expect(year.previousSibling?.textContent).toBe(' ')
    rerender(card(true, '2056'))
    expect(noted()).toEqual([])
    rerender(card(false, '2040'))
    expect(noted()).toEqual([])
  })

  it('leaves a card with no ended line as it was', () => {
    render(<ChartTooltip title="2060" lines={lines(undefined, undefined)} anchor={{ x: 10, y: 10 }} />)
    expect(screen.getByRole('tooltip').querySelector('p')).toHaveTextContent(/^2060$/)
    expect(screen.getByRole('tooltip').querySelector(`.${chartStyles.tooltipEndedRing}`)).toBeNull()
  })
})

describe('a one-line card', () => {
  const lines = ['Buy a flat in 2028, 20% down', 'Buy a flat in 2028, 30% down', 'Rent'].map((label) => ({
    label,
    value: '1,2M €',
    color: '#111111',
  }))

  it('keeps each whole name in the page, so a screen reader reads all of it', () => {
    render(<ChartTooltip title="2040" lines={lines} anchor={{ x: 10, y: 10 }} oneLine />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((li) => li.textContent)).toEqual([
      'Buy a flat in 2028, 20% down1,2M €',
      'Buy a flat in 2028, 30% down1,2M €',
      'Rent1,2M €',
    ])
    expect(screen.getByRole('list')).toHaveClass(chartStyles.tooltipOneLine!)
  })

  it('lets the start of two names that start alike give way first, so where they part stays in sight', () => {
    render(<ChartTooltip title="2040" lines={lines} anchor={{ x: 10, y: 10 }} oneLine />)
    const [first, , rent] = screen.getAllByRole('listitem')
    // The parts that give way in turn: the middle, the rest of the tail, where they part, and the first word last.
    const parts = (cls: string) => first!.querySelector(`.${cls}`)?.textContent
    expect(parts(chartStyles.tooltipNameGives!)).toBe('a flat in 2028, ')
    expect(parts(chartStyles.tooltipNameRest!)).toBe('down')
    expect(parts(chartStyles.tooltipNameFirst!)).toBe('Buy ')
    expect(parts(chartStyles.tooltipNameTail!)).toBe('20% ')
    expect(rent!.querySelector(`.${chartStyles.tooltipNameGives}`)).toBeNull()
    expect(rent!.querySelector(`.${chartStyles.tooltipNameFirst}`)).toBeNull()
    expect(rent!.querySelector(`.${chartStyles.tooltipNameTail}`)).toBeNull()
  })

  it('keeps a middle of a letter or two as it is, at its own width', () => {
    const plans = ['Buy a flat', 'Buy a house'].map((label) => ({ label, value: '1,2M €', color: '#111111' }))
    render(<ChartTooltip title="2040" lines={plans} anchor={{ x: 10, y: 10 }} oneLine />)
    const flat = screen.getAllByRole('listitem')[0]!
    expect(flat.querySelector(`.${chartStyles.tooltipNameKept}`)).toHaveTextContent(/^a$/)
    expect(flat.querySelector(`.${chartStyles.tooltipNameGives}`)).toBeNull()
  })

  it('keeps a one-word start whole beside its tail, with no middle to give way', () => {
    const plans = ['Plan', 'Plan B'].map((label) => ({ label, value: '1,2M €', color: '#111111' }))
    render(<ChartTooltip title="2040" lines={plans} anchor={{ x: 10, y: 10 }} oneLine />)
    const b = screen.getAllByRole('listitem')[1]!
    expect([...b.querySelectorAll(`.${chartStyles.tooltipName} > span`)].map((part) => part.textContent)).toEqual([
      'Plan ',
      'B',
    ])
    expect(b.querySelector(`.${chartStyles.tooltipNameGives}`)).toBeNull()
  })

  it('keys each row with the list’s own swatch, dashed or dotted as its line is drawn', () => {
    const keyed = [
      { label: 'Saved', value: '1k €', color: '#111111' },
      { label: 'Open', value: '2k €', color: '#222222', dashed: true },
      { label: 'From today', value: '3k €', color: '#222222', dotted: true },
    ]
    const { unmount } = render(<ChartTooltip title="2040" lines={keyed} anchor={{ x: 10, y: 10 }} oneLine />)
    const keys = screen.getAllByRole('listitem').map((li) => li.querySelector(`.${chartStyles.tooltipKey}`)!)
    expect(keys.map((key) => key.querySelectorAll('path').length)).toEqual([0, 4, 0])
    expect(keys.map((key) => key.querySelectorAll('circle').length)).toEqual([0, 0, 3])
    expect(keys[0]!.firstElementChild).toHaveStyle({ background: '#111111' })
    unmount()
    // A card of another chart keeps its round dots.
    render(<ChartTooltip title="2040" lines={keyed} anchor={{ x: 10, y: 10 }} />)
    expect(screen.getByRole('tooltip').querySelector(`.${chartStyles.tooltipKey}`)).toBeNull()
    expect(screen.getByRole('tooltip').querySelectorAll(`.${chartStyles.tooltipSwatch}`)).toHaveLength(3)
  })

  it('marks words in place of a figure, which alone may wrap', () => {
    const withStatus = [...lines, { label: 'Later', value: 'starts Jul 2027', color: '#444444', status: true }]
    render(<ChartTooltip title="2040" lines={withStatus} anchor={{ x: 10, y: 10 }} oneLine />)
    const values = screen.getAllByRole('listitem').map((li) => li.querySelector(`.${chartStyles.tooltipValue}`)!)
    expect(values.map((v) => v.classList.contains(chartStyles.tooltipStatus!))).toEqual([false, false, false, true])
  })

  it('leaves a card without it as it was', () => {
    render(<ChartTooltip title="2040" lines={lines} anchor={{ x: 10, y: 10 }} />)
    expect(screen.getByRole('list')).not.toHaveClass(chartStyles.tooltipOneLine!)
    expect(screen.getByRole('tooltip').querySelector(`.${chartStyles.tooltipName}`)).toBeNull()
  })
})

describe('a card with its lines’ own keys', () => {
  it('keys each row as its line is drawn, and leaves each name in one piece to wrap', () => {
    const lines = [
      { label: 'December', value: '1k €', color: '#111111' },
      { label: '6-month average, whole month', value: '2k €', color: '#222222', dashed: true },
    ]
    render(<ChartTooltip title="By 31 Dec" lines={lines} anchor={{ x: 10, y: 10 }} lineKeys />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((li) => li.querySelectorAll(`.${chartStyles.tooltipKey} path`).length)).toEqual([0, 4])
    expect(screen.getByRole('list')).not.toHaveClass(chartStyles.tooltipOneLine!)
    expect(rows[1]!.querySelector(`.${chartStyles.tooltipName}`)).toBeNull()
    expect(rows[1]).toHaveTextContent('6-month average, whole month2k €')
  })
})

describe('a solid card', () => {
  const draw = (solid: boolean) => {
    docked = true
    const { ref } = scene(window.innerHeight - 300, window.innerHeight - 70)
    const card = <ChartTooltip title="Day 5" lines={[]} anchor={null} chart={ref} {...(solid ? { solid } : {})} />
    return render(card)
  }
  /** Whether a press on the card leaves the focus where it was, so the chart being read does not lose it. */
  const holdsFocus = () => {
    const card = screen.getByRole('tooltip')
    const press = createEvent.mouseDown(card)
    fireEvent(card, press)
    return press.defaultPrevented
  }

  it('takes the presses made on it, and the chart keeps the focus it is read with', () => {
    draw(true)
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipSolid!)
    expect(holdsFocus()).toBe(true)
  })

  it('answers a click itself, so that Safari does not give a finger on it to an option that shows past its edge', () => {
    // React puts a listener on the element for an `onClick`, where every other one is on the root, out of Safari's sight.
    const { unmount } = draw(true)
    expect(screen.getByRole('tooltip').onclick).not.toBeNull()
    unmount()
    draw(false)
    expect(screen.getByRole('tooltip').onclick).toBeNull()
  })

  it('takes them where it floats over the page, but not where it lies over its own chart', () => {
    docked = false
    const card = (y: number) => <ChartTooltip title="Day 5" lines={[]} anchor={{ x: 100, y }} solid />
    const { rerender } = render(card(300))
    expect(screen.getByRole('tooltip')).toHaveClass(chartStyles.tooltipSolid!)
    expect(holdsFocus()).toBe(true)
    // No room above a chart this far up: the card is drawn over it, and the chart is read through it.
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    rerender(card(5))
    expect(screen.getByRole('tooltip')).not.toHaveClass(chartStyles.tooltipSolid!)
    expect(holdsFocus()).toBe(false)
  })

  it('is asked for: any other card lets them through', () => {
    draw(false)
    expect(screen.getByRole('tooltip')).not.toHaveClass(chartStyles.tooltipSolid!)
    expect(holdsFocus()).toBe(false)
  })
})
