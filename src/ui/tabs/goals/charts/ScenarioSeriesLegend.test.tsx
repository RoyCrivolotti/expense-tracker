import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BreakdownSlot, ScenarioSeriesLegend, type ScenarioLegendBreakdown } from './ScenarioSeriesLegend'
import type { PurchaseYearBreakdown } from '#src/engine/index.ts'

const breakdown: PurchaseYearBreakdown = {
  year: 5,
  startInvestedCents: 10_000_000,
  growthCents: 700_000,
  contributionCents: 1_200_000,
  beforePurchaseCents: 11_900_000,
  downPaymentCents: 8_000_000,
  transactionCostsCents: 0,
  totalWithdrawalCents: 8_000_000,
  endInvestedCents: 3_900_000,
  netChangeCents: -6_100_000,
}

function entry(
  id: string,
  label: string,
): ScenarioLegendBreakdown {
  return { id, label, color: '#6366f1', breakdown }
}

describe('ScenarioSeriesLegend', () => {
  afterEach(() => vi.restoreAllMocks())

  it('says what it is told before a year is pointed at, and its usual line otherwise', () => {
    const items = [{ label: 'Path A', color: '#6366f1', valueCents: null }]
    const { rerender } = render(
      <ScenarioSeriesLegend items={items} activeYear={null} breakdowns={[]} hint="Touch the chart." />,
    )
    expect(screen.getByText('Touch the chart.')).toBeInTheDocument()

    rerender(<ScenarioSeriesLegend items={items} activeYear={null} breakdowns={[]} />)
    expect(screen.getByText('Tap or hover the chart to compare values by year.')).toBeInTheDocument()
  })

  it('puts the purchase breakdown in a column of its own when asked, and no column when there is none', () => {
    const items = [{ label: 'Path A', color: '#6366f1', valueCents: 1_000_000 }]
    const { container, rerender } = render(
      <ScenarioSeriesLegend items={items} activeYear={5} breakdowns={[entry('1', 'Path A')]} extrasBeside />,
    )
    const extras = container.querySelector('[class*="besideExtras"]')!
    expect(extras).toHaveTextContent('Down payment + fees')
    expect(container.querySelector('[class*="besideMain"]')).toHaveTextContent('Year 5')
    expect(container.querySelector('[class*="besideMain"]')).not.toHaveTextContent('Down payment')

    rerender(<ScenarioSeriesLegend items={items} activeYear={6} breakdowns={[]} extrasBeside />)
    expect(container.querySelector('[class*="besideExtras"]')).toBeEmptyDOMElement()
  })

  it('keeps two same-named scenarios apart in the purchase breakdown', () => {
    // Scenario names are not unique (Duplicate makes "<name> (copy)", and a name can be
    // reused), so keying the breakdown by name made React warn and merge the two.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(
      <ScenarioSeriesLegend
        items={[{ label: 'Path A', color: '#6366f1', valueCents: 1_000_000 }]}
        activeYear={5}
        breakdowns={[entry('1', 'Path A'), entry('2', 'Path A')]}
      />,
    )

    expect(screen.getAllByText('Path A', { selector: 'p' })).toHaveLength(2)
    expect(error).not.toHaveBeenCalled()
  })

  it('says the month of a purchase on a calendar, and names its amounts by the purchase and not by a year', () => {
    const items = [{ label: 'Path A', color: '#6366f1', valueCents: 1_000_000 }]
    const { rerender } = render(
      <ScenarioSeriesLegend items={items} activeYear={5} breakdowns={[entry('1', 'Path A')]} />,
    )
    expect(screen.getByText('Start of year')).toBeInTheDocument()
    expect(screen.getByText('End invested')).toBeInTheDocument()

    const dated = { ...entry('1', 'Path A'), bought: 'Oct 2036', money: '2026 euros' }
    rerender(<ScenarioSeriesLegend items={items} activeYear={5} breakdowns={[dated]} />)
    expect(screen.getByText('Path A, bought Oct 2036, in 2026 euros')).toBeInTheDocument()
    expect(screen.getByText('A year earlier')).toBeInTheDocument()
    expect(screen.getByText('Left after buying')).toBeInTheDocument()
    expect(screen.queryByText(/Start of year|End invested|prior year/)).not.toBeInTheDocument()
  })

  it("says the purchase breakdown is in the plan's euros when the values above it are nominal, and only then", () => {
    const props = {
      items: [{ label: 'Path A', color: '#6366f1', valueCents: 1_000_000 }],
      activeYear: 5,
      breakdowns: [entry('1', 'Path A')],
    }
    const { rerender } = render(<ScenarioSeriesLegend {...props} />)
    expect(screen.queryByText(/in the plan's euros, not in the Nominal values/)).not.toBeInTheDocument()

    rerender(<ScenarioSeriesLegend {...props} breakdownInTodaysMoney />)
    expect(screen.getByText(/in the plan's euros, not in the Nominal values/)).toBeInTheDocument()
  })

  it('is only the hint, the year and the breakdown where the chips above hold the scenarios', () => {
    const props = { items: [], breakdowns: [], chipsAbove: true, hint: 'See the chips.' }
    const { container, rerender } = render(<ScenarioSeriesLegend {...props} activeYear={null} />)
    expect(screen.getByText('See the chips.')).toBeInTheDocument()
    expect(container.querySelector('ul')).toBeNull()
    rerender(<ScenarioSeriesLegend {...props} activeYear={7} />)
    expect(screen.getByText('Year 7')).toBeInTheDocument()
  })

  it('is nothing at all with no rows and no chips above', () => {
    const { container } = render(<ScenarioSeriesLegend items={[]} activeYear={null} breakdowns={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('always shows the year header and the figures', () => {
    const items = [{ label: 'Path A', color: '#6366f1', valueCents: 250_000_00 }]
    render(<ScenarioSeriesLegend items={items} activeYear={12} breakdowns={[]} />)
    expect(screen.getByText('Year 12')).toBeInTheDocument()
    expect(screen.getByText('Path A')).toBeInTheDocument()
  })

  describe('where the purchase breakdown sits', () => {
    const base = {
      items: [{ label: 'Path A', color: '#6366f1', valueCents: 1_000_000 }],
      activeYear: 5,
      breakdowns: [entry('1', 'Path A')],
    }
    // The breakdown's own wrapper, and the thing that holds it.
    const holder = () => screen.getByText('Down payment + fees').closest('[class*="breakdownStack"]')?.parentElement

    it('floats over the wide chart, so showing it takes no room from the page', () => {
      render(<ScenarioSeriesLegend {...base} layout="chips" />)
      expect(holder()?.className).toMatch(/floater/)
    })

    it('floats on the side it is given, away from the year being pointed at', () => {
      const { rerender } = render(<ScenarioSeriesLegend {...base} layout="chips" />)
      expect(holder()?.className).toMatch(/floaterEnd/)
      rerender(<ScenarioSeriesLegend {...base} layout="chips" floatSide="start" />)
      expect(holder()?.className).toMatch(/floaterStart/)
    })

    it('stays in the flow on the phone, where it has the width of the card', () => {
      render(<ScenarioSeriesLegend {...base} layout="rows" />)
      expect(holder()?.className).not.toMatch(/floater/)
    })

    it('floats the year 0 note too, and only when there is something to show', () => {
      const { rerender } = render(<ScenarioSeriesLegend {...base} breakdowns={[]} layout="chips" />)
      expect(screen.queryByText(/House already owned/)).not.toBeInTheDocument()
      rerender(<ScenarioSeriesLegend {...base} breakdowns={[]} yearZeroHint layout="chips" />)
      expect(screen.getByText(/House already owned/).parentElement?.className).toMatch(/floater/)
    })
  })
})

describe('BreakdownSlot', () => {
  const props = { breakdowns: [], yearZeroHint: false, breakdownInTodaysMoney: false, reserve: false }

  it('is what it is given until a purchase year is pointed at, and then the breakdown instead', () => {
    const { rerender } = render(<BreakdownSlot {...props}>The chart's note</BreakdownSlot>)
    expect(screen.getByText("The chart's note")).toBeInTheDocument()

    rerender(
      <BreakdownSlot {...props} breakdowns={[entry('a', 'Path A')]}>
        The chart's note
      </BreakdownSlot>,
    )
    expect(screen.queryByText("The chart's note")).not.toBeInTheDocument()
    expect(screen.getByText('Path A')).toBeInTheDocument()
  })

  it('shows the note on a house already owned at year 0 in the same place', () => {
    render(
      <BreakdownSlot {...props} yearZeroHint>
        The chart's note
      </BreakdownSlot>,
    )
    expect(screen.getByText(/House already owned/)).toBeInTheDocument()
  })

  it("keeps room for a breakdown only where a line has a purchase, and a taller one when it says today's money", () => {
    const { container, rerender } = render(<BreakdownSlot {...props}>x</BreakdownSlot>)
    const classes = () => (container.firstElementChild as HTMLElement).className
    const plain = classes()
    rerender(
      <BreakdownSlot {...props} reserve>
        x
      </BreakdownSlot>,
    )
    const reserved = classes()
    expect(reserved).not.toBe(plain)
    rerender(
      <BreakdownSlot {...props} reserve breakdownInTodaysMoney>
        x
      </BreakdownSlot>,
    )
    expect(classes()).not.toBe(reserved)
  })
})

describe('ScenarioSeriesLegend amounts', () => {
  const items = [{ label: 'Path A, from today', color: '#6366f1', dotted: true, valueCents: 253_000_000 }]

  it("writes millions to two decimals, with the scenarios' chips above the chart or without them", () => {
    const props = { items, activeYear: 5, breakdowns: [] }
    const { rerender } = render(<ScenarioSeriesLegend {...props} chipsAbove />)
    expect(screen.getByText('2,53M €')).toBeInTheDocument()
    rerender(<ScenarioSeriesLegend {...props} />)
    expect(screen.getByText('2,53M €')).toBeInTheDocument()
  })
})
