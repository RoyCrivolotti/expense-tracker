import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeLookup, makeTransaction } from '#src/testing/factories.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { TransactionRowBody } from './TransactionRowBody'

function renderRow(count: number) {
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <TransactionRowBody txn={makeTransaction({ id: 4 })} lookup={makeLookup({ attachmentCount: () => count })} />
    </MoneyFormatProvider>,
  )
}

describe('TransactionRowBody, the receipt mark', () => {
  it('shows how many receipts the transaction has, from the count, whether or not the list was read', () => {
    renderRow(3)
    expect(screen.getByRole('img', { name: '3 receipts' })).toBeInTheDocument()
  })

  it('says receipt, not receipts, for one', () => {
    renderRow(1)
    expect(screen.getByRole('img', { name: '1 receipt' })).toBeInTheDocument()
  })

  it('shows no mark for none', () => {
    renderRow(0)
    expect(screen.queryByRole('img', { name: /receipt/ })).toBeNull()
  })
})

describe('TransactionRowBody, the category disc', () => {
  function renderWith(category: { id: number; name: string; icon?: string } | undefined) {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionRowBody
          txn={makeTransaction({ id: 4, categoryId: 7 })}
          lookup={makeLookup({
            category: () => (category ? { monthlyBudgetCents: 0, sortOrder: 0, active: true, ...category } : undefined),
          })}
        />
      </MoneyFormatProvider>,
    )
    return container.querySelector<HTMLElement>('[aria-hidden]')!
  }

  it('shows the first letter on its category’s colour, hidden from screen readers that hear the name', () => {
    const disc = renderWith({ id: 7, name: 'dining out' })
    expect(disc).toHaveTextContent('D')
    expect(disc.style.getPropertyValue('--disc')).toBe('var(--category-hue-2)')
  })

  it('shows the emoji instead where the category has one', () => {
    expect(renderWith({ id: 7, name: 'Dining out', icon: '🍝' })).toHaveTextContent('🍝')
  })

  it('shows a grey question mark for a category that no longer exists', () => {
    const disc = renderWith(undefined)
    expect(disc).toHaveTextContent('?')
    expect(disc.style.getPropertyValue('--disc')).toBe('var(--category-hue-none)')
  })
})

describe('TransactionRowBody, the kind of an amount', () => {
  function renderKind(
    type: 'expense' | 'income' | 'refund' | 'investment',
    amountCents: number,
    status: 'posted' | 'forecast' = 'posted',
  ) {
    const { container } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionRowBody
          txn={makeTransaction({ id: 4, type, amountCents, status })}
          lookup={makeLookup()}
          showBudgetMonth={false}
        />
      </MoneyFormatProvider>,
    )
    const amount = container.querySelector<HTMLElement>('[style*="color"]')!
    const rail = container.querySelector<HTMLElement>('[class*="railMeta"]')!
    const meta = container.querySelector<HTMLElement>('[class*="meta"]:not([class*="railMeta"])')!
    return { rail: rail.textContent ?? '', meta: meta.textContent ?? '', color: amount.style.color }
  }

  it('names a refund under its amount, not in the line that trims, and draws the amount in the text colour, not blue', () => {
    const { rail, meta, color } = renderKind('refund', 1_499)
    expect(rail).toBe('Refund')
    expect(meta).not.toMatch(/Refund/)
    expect(color).toBe('var(--color-text)')
  })

  it('names money put into an investment, and money taken back out of one, in the text colour', () => {
    expect(renderKind('investment', 40_000)).toMatchObject({ color: 'var(--color-text)', rail: 'Invested' })
    expect(renderKind('investment', -40_000).rail).toBe('Withdrawn')
  })

  it('keeps the word beside a forecast', () => {
    expect(renderKind('investment', 40_000, 'forecast').rail).toBe('InvestedForecast')
  })

  it('adds no word to money in or spent, and keeps money in green', () => {
    const income = renderKind('income', 320_000)
    expect(income.rail).toBe('')
    expect(income.color).toBe('var(--exp-income)')
    expect(renderKind('expense', 6_320).rail).toBe('')
  })
})
