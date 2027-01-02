import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import chartStyles from '#src/ui/charts/charts.module.css'
import { NetWorthHistoryChart } from './NetWorthHistoryChart'
import type { WealthAccount, WealthCheckin } from '#src/types.ts'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

const accounts: WealthAccount[] = [
  { id: 1, name: 'Broker', kind: 'investment', sortOrder: 0, archived: false },
  { id: 2, name: 'Savings', kind: 'cash', sortOrder: 1, archived: false },
]

function checkin(
  id: number,
  date: string,
  broker: number,
  savings: number,
): WealthCheckin {
  return {
    id,
    checkinDate: date,
    createdAt: `${date}T00:00:00.000Z`,
    entries: [
      { accountId: 1, valueCents: broker },
      { accountId: 2, valueCents: savings },
    ],
  }
}

/** Local calendar date `n` months of thirty days ago; zero is today, on the axis's right edge. */
function monthsAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n * 30)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** The check-in dots, without the rings round the highest and the lowest. */
const dots = (container: HTMLElement) => [...container.querySelectorAll(`circle.${chartStyles.scatterDot}`)]
const rings = (container: HTMLElement) => [...container.querySelectorAll(`circle.${chartStyles.extremeRing}`)]
const marked = (container: HTMLElement) =>
  [...container.querySelectorAll(`text.${chartStyles.extremeLabel}`)].map((l) => l.textContent)

describe('NetWorthHistoryChart', () => {
  it('renders nothing with no check-ins', () => {
    const { container } = render(<NetWorthHistoryChart checkins={[]} accounts={accounts} />)
    expect(container.firstChild).toBeNull()
  })

  it('asks for a second check-in before drawing anything', () => {
    render(<NetWorthHistoryChart checkins={[checkin(1, monthsAgo(1), 100, 50)]} accounts={accounts} />)
    expect(screen.getByText(/Log a second check-in/)).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it("says balances are as logged, in euros on your account, since the plan chart beside it is in the plan's euros", () => {
    render(
      <NetWorthHistoryChart
        checkins={[checkin(1, monthsAgo(6), 100_000_00, 20_000_00), checkin(2, monthsAgo(3), 110_000_00, 25_000_00)]}
        accounts={accounts}
      />,
    )
    expect(screen.getByText('Balances as logged, in euros on your account on each day.')).toBeInTheDocument()
  })

  it('joins the check-ins as net worth and invested lines on a calendar axis', () => {
    const checkins = [
      checkin(1, monthsAgo(6), 100_000_00, 20_000_00),
      checkin(2, monthsAgo(3), 110_000_00, 25_000_00),
      checkin(3, monthsAgo(0), 125_000_00, 20_000_00),
    ]
    const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)

    expect(screen.getByRole('img', { name: /^Net worth and invested balance by check-in\./ })).toBeInTheDocument()
    // Three readings, two series, each joined: six dots and two connecting paths.
    expect(dots(container)).toHaveLength(6)
    expect(container.querySelectorAll('path[class*="scatterLine"]')).toHaveLength(2)
    expect(screen.getByText('Net worth')).toBeInTheDocument()
    expect(screen.getByText('Invested')).toBeInTheDocument()
    // Six months of readings fit the default one-year window.
    expect(screen.getByRole('radio', { name: '1Y' })).toBeChecked()

    // Focusing the last step names both readings in the tooltip, alongside the legend.
    fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })
    expect(screen.getAllByText('Net worth')).toHaveLength(2)
    expect(screen.getAllByText('Invested')).toHaveLength(2)
  })

  it.each([
    ['0,00 €', 0],
    ['5,0M €', 500_000_000],
  ])('has one amount on its axis where no check-in moved it: %s', (amount, broker) => {
    const checkins = [checkin(1, monthsAgo(3), broker, 0), checkin(2, monthsAgo(0), broker, 0)]
    const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    expect([...container.querySelectorAll(`text.${chartStyles.yLabel}`)].map((t) => t.textContent)).toEqual([amount])
  })

  it('stops only on its check-ins, titled with their days, however far the keys go', () => {
    const checkins = [checkin(1, monthsAgo(11), 100_000_00, 20_000_00), checkin(2, monthsAgo(0), 125_000_00, 20_000_00)]
    render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    fireEvent.keyDown(screen.getByRole('img'), { key: 'Home' })
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^\d{1,2} \w{3} \d{4}Net worth/)
    for (let i = 0; i < 4; i++) fireEvent.keyDown(screen.getByRole('img'), { key: 'ArrowRight' })
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent(/^\d{1,2} \w{3} \d{4}Net worth/)
    expect(tooltip).toHaveTextContent(/1\d{2}k €/)
    expect(tooltip).not.toHaveTextContent(/Net worth, /)
  })

  it('adds an assets line once a debt is logged, so a mortgage does not read as a loss', () => {
    const withMortgage = [
      ...accounts,
      { id: 3, name: 'Mortgage', kind: 'debt' as const, sortOrder: 2, archived: false },
    ]
    const before = checkin(1, monthsAgo(3), 100_000_00, 50_000_00)
    const bought: WealthCheckin = {
      ...checkin(2, monthsAgo(0), 100_000_00, 10_000_00),
      entries: [
        { accountId: 1, valueCents: 100_000_00 },
        { accountId: 2, valueCents: 10_000_00 },
        { accountId: 3, valueCents: 300_000_00 },
      ],
    }
    const { container, rerender } = render(<NetWorthHistoryChart checkins={[before, bought]} accounts={withMortgage} />)

    expect(screen.getByText('Assets')).toBeInTheDocument()
    expect(dots(container)).toHaveLength(6)
    expect(screen.getByRole('img', { name: /assets/ })).toBeInTheDocument()

    // The same accounts with no debt balance logged: two lines, as before.
    rerender(
      <NetWorthHistoryChart
        checkins={[before, checkin(2, monthsAgo(0), 110_000_00, 10_000_00)]}
        accounts={withMortgage}
      />,
    )
    expect(screen.queryByText('Assets')).not.toBeInTheDocument()
    expect(dots(container)).toHaveLength(4)
  })

  it('drops readings outside a narrower window and widens on request', () => {
    const checkins = [checkin(1, monthsAgo(30), 100_000_00, 0), checkin(2, monthsAgo(1), 150_000_00, 0)]
    const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    expect(screen.getByRole('radio', { name: '5Y' })).toBeChecked()
    expect(dots(container)).toHaveLength(4)

    fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
    expect(dots(container)).toHaveLength(2)
  })

  it('says so when a chosen window holds no check-in, instead of drawing a flat zero', () => {
    const checkins = [checkin(1, monthsAgo(30), 100_000_00, 0), checkin(2, monthsAgo(13), 150_000_00, 0)]
    const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
    fireEvent.click(screen.getByRole('radio', { name: '3M' }))

    expect(screen.getByText('No check-in in the last 3M. Widen the window to see them.')).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(dots(container)).toHaveLength(4)
  })

  describe('the highest and the lowest net worth in view', () => {
    // Net worth is the two balances together: 430k, 405k, 464k, 441k. Invested alone is lowest and highest on other days.
    const dipped = [
      checkin(1, monthsAgo(9), 400_000_00, 30_000_00),
      checkin(2, monthsAgo(6), 395_000_00, 10_000_00),
      checkin(3, monthsAgo(3), 390_000_00, 74_000_00),
      checkin(4, monthsAgo(0), 420_000_00, 21_000_00),
    ]

    it('are ringed on the net worth line and named with their figures', () => {
      const { container } = render(<NetWorthHistoryChart checkins={dipped} accounts={accounts} />)
      const netWorth = dots(container).slice(0, 4)
      const [high, low] = rings(container)

      expect(marked(container)).toEqual(['High 464k €', 'Low 405k €'])
      expect(rings(container)).toHaveLength(2)
      expect([high?.getAttribute('cx'), high?.getAttribute('cy')]).toEqual([
        netWorth[2]?.getAttribute('cx'),
        netWorth[2]?.getAttribute('cy'),
      ])
      expect([low?.getAttribute('cx'), low?.getAttribute('cy')]).toEqual([
        netWorth[1]?.getAttribute('cx'),
        netWorth[1]?.getAttribute('cy'),
      ])
      expect((high as SVGCircleElement).style.stroke).toBe((netWorth[0] as SVGCircleElement).style.fill)
    })

    it('are in the name a screen reader is given, with their days', () => {
      render(<NetWorthHistoryChart checkins={dipped} accounts={accounts} />)

      expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(
        /^Net worth and invested balance by check-in\. Net worth was highest at 464k € on \d{1,2} \w{3} \d{4} and lowest at 405k € on \d{1,2} \w{3} \d{4}\.$/,
      )
    })

    it('are those of the window chosen, not of every check-in', () => {
      const checkins = [checkin(0, monthsAgo(30), 900_000_00, 0), ...dipped]
      const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
      expect(marked(container)).toEqual(['High 900k €', 'Low 405k €'])

      fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
      expect(marked(container)).toEqual(['High 464k €', 'Low 405k €'])

      // The last three months hold the last two check-ins.
      fireEvent.click(screen.getByRole('radio', { name: '3M' }))
      expect(marked(container)).toEqual(['High 464k €', 'Low 441k €'])
    })

    it('are not marked on a window that holds one check-in', () => {
      const checkins = [checkin(1, monthsAgo(30), 405_000_00, 0), checkin(2, monthsAgo(0), 464_000_00, 0)]
      const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
      expect(marked(container)).toEqual(['High 464k €', 'Low 405k €'])

      fireEvent.click(screen.getByRole('radio', { name: '1Y' }))
      expect(dots(container)).toHaveLength(2)
      expect(rings(container)).toHaveLength(0)
      expect(marked(container)).toEqual([])
    })

    it('mark the most recent of two check-ins at the same net worth', () => {
      const checkins = [
        checkin(1, monthsAgo(9), 464_000_00, 0),
        checkin(2, monthsAgo(6), 405_000_00, 0),
        checkin(3, monthsAgo(3), 464_000_00, 0),
        checkin(4, monthsAgo(0), 405_000_00, 0),
      ]
      const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={accounts} />)
      const netWorth = dots(container).slice(0, 4)
      const [high, low] = rings(container)

      expect(high?.getAttribute('cx')).toBe(netWorth[2]?.getAttribute('cx'))
      expect(low?.getAttribute('cx')).toBe(netWorth[3]?.getAttribute('cx'))
    })

    it('are left unmarked when the two figures read the same', () => {
      const flat = [
        checkin(1, monthsAgo(6), 464_100_00, 0),
        checkin(2, monthsAgo(3), 464_400_00, 0),
        checkin(3, monthsAgo(0), 464_200_00, 0),
      ]
      const { container } = render(<NetWorthHistoryChart checkins={flat} accounts={accounts} />)

      expect(rings(container)).toHaveLength(0)
      expect(marked(container)).toEqual([])
      expect(screen.getByRole('img', { name: 'Net worth and invested balance by check-in' })).toBeInTheDocument()
    })

    it('step back while a check-in is read, so the card and its dots are not over them', () => {
      const { container } = render(<NetWorthHistoryChart checkins={dipped} accounts={accounts} />)

      fireEvent.keyDown(screen.getByRole('img'), { key: 'Home' })
      expect(marked(container)).toEqual([])
      expect(rings(container)).toHaveLength(2)
      expect(screen.getByRole('tooltip')).toHaveTextContent('430k €')
    })

    it('come back, with no empty card, when a shorter window leaves out the check-in being read', () => {
      const { container } = render(<NetWorthHistoryChart checkins={dipped} accounts={accounts} />)
      fireEvent.keyDown(screen.getByRole('img'), { key: 'End' })
      expect(screen.getByRole('tooltip')).toHaveTextContent('441k €')

      // The last of four check-ins was read, and the last three months hold two.
      fireEvent.click(screen.getByRole('radio', { name: '3M' }))
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      expect(marked(container)).toEqual(['High 464k €', 'Low 441k €'])
    })

    it('are marked below zero, where the high is the smaller debt', () => {
      const withLoan = [...accounts, { id: 3, name: 'Loan', kind: 'debt' as const, sortOrder: 2, archived: false }]
      const owed = [-20_000_00, -64_000_00, -3_000_00].map((net, i) => ({
        ...checkin(i + 1, monthsAgo(6 - i * 3), 0, 0),
        entries: [
          { accountId: 1, valueCents: 5_000_00 },
          { accountId: 3, valueCents: 5_000_00 - net },
        ],
      }))
      const { container } = render(<NetWorthHistoryChart checkins={owed} accounts={withLoan} />)

      expect(marked(container)).toEqual(['High -3k €', 'Low -64k €'])
    })

    it('are those of net worth where a debt puts an assets line over it', () => {
      const withMortgage = [
        ...accounts,
        { id: 3, name: 'Mortgage', kind: 'debt' as const, sortOrder: 2, archived: false },
      ]
      const owing = (
        id: number,
        date: string,
        broker: number,
        debt: number,
      ): WealthCheckin => ({
        ...checkin(id, date, broker, 0),
        entries: [
          { accountId: 1, valueCents: broker },
          { accountId: 3, valueCents: debt },
        ],
      })
      const checkins = [
        owing(1, monthsAgo(6), 500_000_00, 300_000_00),
        owing(2, monthsAgo(3), 520_000_00, 290_000_00),
        owing(3, monthsAgo(0), 510_000_00, 295_000_00),
      ]
      const { container } = render(<NetWorthHistoryChart checkins={checkins} accounts={withMortgage} />)

      expect(marked(container)).toEqual(['High 230k €', 'Low 200k €'])
      expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(
        /^Net worth, assets and invested balance by check-in\. Net worth was highest at 230k € /,
      )
    })

    it('keep the plot its height by making the chart taller by the room over it', () => {
      const { container } = render(<NetWorthHistoryChart checkins={dipped} accounts={accounts} />)
      const [, , , height] = (container.querySelector('svg[role="img"]')?.getAttribute('viewBox') ?? '').split(' ')
      const plot = container.querySelector('clipPath rect')

      expect(height).toBe('226')
      expect(plot?.getAttribute('y')).toBe('22')
      // 220 less the usual 16 over the plot and 28 under it, and the clip's extra pixel.
      expect(plot?.getAttribute('height')).toBe('177')
    })
  })

  it.each([
    { reading: 'the first, which is low', key: 'Home', side: 'tooltipAbove' as const },
    { reading: 'the last, which is high', key: 'End', side: 'tooltipBelow' as const },
  ])('keeps its tooltip inside its own card on a phone, off the points of $reading', ({ key, side }) => {
    installFakeMatchMedia(() => true)
    const box = (
      top: number,
      bottom: number,
    ) => ({ top, bottom, height: bottom - top, width: 300 }) as DOMRect
    // The chart has 40px of its card on either side.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // The bars are measured by laying their lengths out, and here there are none.
      if (this.dataset.length) return box(0, 0)
      return this.matches('section') ? box(0, 260) : box(40, 220)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(90)
    const { container } = render(
      <NetWorthHistoryChart
        checkins={[checkin(1, monthsAgo(2), 100, 50), checkin(2, monthsAgo(1), 200, 80)]}
        accounts={accounts}
      />,
    )
    fireEvent.keyDown(container.querySelector('svg[role="img"]')!, { key })
    const tooltip = screen.getByRole('tooltip')
    vi.restoreAllMocks()

    expect(tooltip).toHaveClass(chartStyles[side]!)
    expect(Number.parseFloat(tooltip.style.getPropertyValue('--dock-past'))).toBeLessThanOrEqual(-50)
  })
})
