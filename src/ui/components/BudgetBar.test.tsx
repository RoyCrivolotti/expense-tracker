import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { BudgetBar } from './BudgetBar'
import { sumBudgetHealth, type BudgetStatus } from '#src/engine/categoryBudget.ts'

function renderBar(props: { actualCents: number; budgetCents: number; ratio: number; status: BudgetStatus }) {
  return render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <BudgetBar name="Travel" {...props} />
    </MoneyFormatProvider>,
  )
}

/** The fill is presentational — no role — so read it off the inline width. */
function fillWidth(container: HTMLElement): string {
  const fill = container.querySelector<HTMLElement>('[style*="width"]')
  return fill?.style.width ?? ''
}

/** A row as the Dashboard draws it: ratio and status come from the engine, not from the test. */
function renderHealth(
  actualCents: number,
  budgetCents: number,
  format = { currencyCode: 'EUR', numberLocale: 'de-DE' },
) {
  const row = { categoryId: 1, name: 'Travel', actualCents, budgetCents, ratio: 0, status: 'under' as const }
  const { ratio, status } = sumBudgetHealth([row])
  return render(
    <MoneyFormatProvider {...format}>
      <BudgetBar name="Travel" actualCents={actualCents} budgetCents={budgetCents} ratio={ratio} status={status} />
    </MoneyFormatProvider>,
  )
}

/** What a screen reader is given: the row's text without what is hidden from it. */
function spoken(container: HTMLElement): string {
  const row = container.cloneNode(true) as HTMLElement
  row.querySelectorAll('[aria-hidden]').forEach((el) => el.remove())
  return (row.textContent ?? '').replace(/\s+/g, ' ').trim()
}

describe('BudgetBar', () => {
  it('labels a net-negative category as money back rather than a percentage', () => {
    renderBar({ actualCents: -45000, budgetCents: 100000, ratio: -0.45, status: 'credit' })
    expect(screen.getByText('Money back')).toBeInTheDocument()
    // The old rendering. Asserting its absence is the point of the fix: a
    // green negative percentage read as "45% under budget".
    expect(screen.queryByText('-45%')).not.toBeInTheDocument()
  })

  it('empties the track for a credit instead of drawing the 2% stub', () => {
    // Math.max(2, Math.round(-0.45 * 100)) is 2, so the old code painted a
    // sliver of colour for a category that spent nothing on balance.
    const { container } = renderBar({
      actualCents: -45000,
      budgetCents: 100000,
      ratio: -0.45,
      status: 'credit',
    })
    expect(fillWidth(container)).toBe('0%')
  })

  it('prints the actual with a minus when the category is in credit', () => {
    // Money renders |cents| unless given a sign, so -45000 used to print as
    // "450,00 €" — visually identical to being 350% over budget.
    renderBar({ actualCents: -45000, budgetCents: 100000, ratio: -0.45, status: 'credit' })
    expect(screen.getByText(/−450,00/)).toBeInTheDocument()
  })

  it('does not decorate ordinary spending with a plus', () => {
    renderBar({ actualCents: 45000, budgetCents: 100000, ratio: 0.45, status: 'under' })
    expect(screen.queryByText(/\+450,00/)).not.toBeInTheDocument()
    expect(screen.getByText(/^450,00/)).toBeInTheDocument()
  })

  it('still shows a percentage for the spending states', () => {
    renderBar({ actualCents: 110000, budgetCents: 100000, ratio: 1.1, status: 'over' })
    expect(screen.getByText('110%')).toBeInTheDocument()
  })

  it('keeps the minimum-width stub for a small but real spend', () => {
    const { container } = renderBar({
      actualCents: 1000,
      budgetCents: 100000,
      ratio: 0.01,
      status: 'under',
    })
    expect(fillWidth(container)).toBe('2%')
  })

  it('shows no percentage or words when no budget is set', () => {
    renderBar({ actualCents: -45000, budgetCents: 0, ratio: 0, status: 'under' })
    expect(screen.queryByText('Money back')).not.toBeInTheDocument()
    expect(screen.queryByText('0%')).not.toBeInTheDocument()
  })

  it.each([
    [30, '0%', '2%', ''],
    [100, '1%', '2%', ''],
    [7900, '79%', '79%', ''],
    [8000, '80%', '80%', 'warningText'],
    [8100, '81%', '81%', 'warningText'],
    [9900, '99%', '99%', 'warningText'],
    [10000, '100%', '100%', 'warningText'],
    [10100, '101%', '100%', 'overText'],
    [11900, '119%', '100%', 'overText'],
    [45000, '450%', '100%', 'overText'],
    [123400, '1234%', '100%', 'overText'],
  ])('spending %i of 10000 reads %s with the bar at %s', (actualCents, percent, width, tone) => {
    const { container } = renderHealth(actualCents, 10000)
    expect(fillWidth(container)).toBe(width)
    const { className } = screen.getByText(percent)
    expect(/warningText|overText/.exec(className)?.[0] ?? '').toBe(tone)
  })

  it('draws an empty bar and no percentage when nothing is spent', () => {
    const { container } = renderHealth(0, 4500)
    expect(fillWidth(container)).toBe('0%')
    expect(spoken(container)).toBe('Travel0,00 € / 45,00 €')
  })

  it.each([
    [21430, 18000, { currencyCode: 'EUR', numberLocale: 'de-DE' }, 'Travel214,30 € / 180,00 €119%'],
    [-3600, 8000, { currencyCode: 'EUR', numberLocale: 'de-DE' }, 'Travel−36,00 € / 80,00 €Money back'],
    [123456, 200000, { currencyCode: 'USD', numberLocale: 'en-US' }, 'Travel$1,234.56 / $2,000.0062%'],
  ])('reads name, spent, budget and percentage once, in that order (%i of %i)', (actual, budget, format, text) => {
    expect(spoken(renderHealth(actual, budget, format).container)).toBe(text)
  })
})
