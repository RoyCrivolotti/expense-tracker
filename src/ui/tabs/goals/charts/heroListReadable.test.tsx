import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeScenario } from '#src/testing/factories.ts'
import { defaultMilestones } from '#src/engine/index.ts'
import { NetWorthChart } from './NetWorthChart'
import { PHONE_MQ } from './sheetOrientation'

/**
 * The plan chart in a narrow window that is not a phone, which has a list under it where a phone has a row that opens one,
 * shows its card only while that list cannot be read whole. jsdom lays nothing
 * out, so each test says where the list's rows are: `listTop` is the year heading's top, each row 20px under the last,
 * on a screen 768px tall with a 60px header and a 64px tab bar. The chart sits well above the list, with room over it.
 */
let listTop = 0
/** The top of everything else, the chart among it: 260, with room above it, unless a test moves it. */
let chartTop = 260

function rect(
  top: number,
  height: number,
): DOMRect {
  return { top, bottom: top + height, height, left: 0, right: 300, width: 300 } as DOMRect
}

/** What holds a phone's row. */
const holdsRow = (el: Element) => el.querySelector(':scope > button[data-keeps-reading]') !== null

beforeEach(() => {
  chartTop = 260
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const probe = this.dataset.length
    if (holdsRow(this)) return rect(listTop, 44)
    if (probe !== undefined) return rect(0, probe.includes('--exp-bottom-bar') ? 64 : 60)
    const list = this.closest('ul')?.parentElement ?? (this.tagName === 'P' ? this.parentElement : null)
    if (list?.querySelector(':scope > ul') && (this.tagName === 'LI' || this.parentElement === list)) {
      const rows = [...list.querySelectorAll(':scope > p, :scope > ul > li')]
      const index = rows.indexOf(this)
      if (index >= 0) return rect(listTop + index * 20, 20)
    }
    return rect(chartTop, 160)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function narrow(on: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: on && query !== PHONE_MQ,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function Chart() {
  const plan = makeScenario({ id: 1, name: 'Plan', isActive: true })
  const other = makeScenario({ id: 2, name: 'Other', monthlyContributionCents: 200_000 })
  return (
    <NetWorthChart
      milestones={defaultMilestones()}
      scenarios={[plan, other]}
      draft={plan}
      activeId={plan.id}
      variant="hero"
    />
  )
}

/** Presses year 5 with the keyboard, which a finger does the same way, and lets the spoken sentence settle. */
function press() {
  vi.useFakeTimers()
  const { container } = render(<Chart />)
  const svg = container.querySelector('svg[role="img"]')!
  fireEvent.keyDown(svg, { key: 'Home' })
  for (let i = 0; i < 5; i++) fireEvent.keyDown(svg, { key: 'ArrowRight' })
  act(() => {
    vi.advanceTimersByTime(600)
  })
  return { container, svg, told: () => screen.getByRole('status').textContent }
}

describe('the plan chart’s card in a narrow window, beside the list under it', () => {
  it('is not shown while the list is whole on screen, and the year stays marked and read out', () => {
    narrow(true)
    listTop = 420
    const { container, told } = press()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(container.querySelector('svg line[class*="crosshair"]')).not.toBeNull()
    expect(container.textContent).toContain('Year 5')
    expect(told()).toMatch(/^Year 5\. /)
  })

  it('is shown while a row of the list is cut, and the screen reader hears the same sentence', () => {
    narrow(true)
    listTop = 420
    const whole = press()
    const sentence = whole.told()
    whole.container.remove()
    vi.useRealTimers()
    listTop = 650
    const cut = press()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 5')
    expect(cut.told()).toBe(sentence)
  })

  it('comes when the page scrolls the list off the bottom while the finger is down, and goes when it comes back', () => {
    narrow(true)
    listTop = 420
    press()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    listTop = 650
    act(() => {
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(20)
    })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    listTop = 420
    act(() => {
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(20)
    })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('is not drawn over the list: with the chart at the top and the list cut under it, the rows in sight are the reading', () => {
    narrow(true)
    // The chart just under the 60px header, no room for a card above it; the list starts under it and runs off the
    // bottom of the screen.
    chartTop = 70
    listTop = 660
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
    const { container, told } = press()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(container.textContent).toContain('Year 5')
    expect(told()).toMatch(/^Year 5\. /)
  })

  it('may sit below the chart where the list is out of sight altogether', () => {
    narrow(true)
    chartTop = 70
    listTop = 900
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
    press()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 5')
  })

  it('changes nothing on a computer, where the chips above the chart are the reading', () => {
    narrow(false)
    listTop = 650
    press()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // Nor a spoken sentence, which a computer has never had.
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('the plan chart’s card on a phone, beside the row under it', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  const row = () => screen.getByRole('button', { name: /in full Open$/ })

  it('is shown with the row whole on screen, since the row gives no figures', () => {
    phone()
    listTop = 420
    press()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Year 5')
    expect(row()).toHaveTextContent('Year 5')
  })

  /** A card of 200px, with the chart up against the tabs unless told where, so with no room above it. */
  const underTheTabs = (
    row: number,
    chart = 70,
  ) => {
    phone()
    chartTop = chart
    listTop = row
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
    return press()
  }

  it('goes under the row, not over it, where it has no room above the chart', () => {
    underTheTabs(270)
    const card = screen.getByRole('tooltip')
    expect(card).toHaveTextContent('Year 5')
    // The chart ends at 230px and the row at 314px, where the card starts.
    expect(card.style.getPropertyValue('--dock-past')).toBe('84px')
    expect(card.style.maxHeight).toBe('')
  })

  it('goes there whole rather than be cut above the chart, where there is room for part of it', () => {
    underTheTabs(400, 200)
    const card = screen.getByRole('tooltip')
    expect(card.style.getPropertyValue('--dock-past')).toBe('84px')
    expect(card.className).toMatch(/tooltipBelow/)
    expect(card.style.maxHeight).toBe('')
  })

  it('is cut to the room under the row, not to the room under the chart', () => {
    underTheTabs(530)
    // From the row's foot at 574px to the tab bar at 704px, less the gap it keeps.
    expect(screen.getByRole('tooltip').style.maxHeight).toBe('70px')
  })

  it('is not shown with no room on either side: the row names the year and opens it', () => {
    const { told } = underTheTabs(680)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(row()).toHaveTextContent('Year 5')
    expect(told()).toMatch(/^Year 5\. /)
  })
})
