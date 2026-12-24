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
