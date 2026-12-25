import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { TypeSelector } from './TransactionFields'
import { FORM_TYPES, type TypeChoice } from './transactionTypes'

function Chooser({ start = 'expense' }: { start?: TypeChoice }) {
  const [type, setType] = useState<TypeChoice>(start)
  return <TypeSelector options={FORM_TYPES} value={type} onChange={setType} />
}

describe('TypeSelector', () => {
  it('is a group named Type, which a screen reader hears with the chosen one', () => {
    render(<Chooser />)
    const group = screen.getByRole('radiogroup', { name: 'Type' })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Expense' })).toHaveAttribute('aria-checked', 'true')
    for (const name of ['Income', 'Invest', 'Withdraw', 'Refund'])
      expect(screen.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'false')
  })

  it('is one stop for Tab, on the chosen type', () => {
    render(<Chooser start="refund" />)
    expect(screen.getByRole('radio', { name: 'Refund' })).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('radio', { name: 'Expense' })).toHaveAttribute('tabindex', '-1')
  })

  it('moves the choice with the arrow keys, as the app’s other choices do, and wraps', () => {
    render(<Chooser />)
    const expense = screen.getByRole('radio', { name: 'Expense' })
    expense.focus()
    fireEvent.keyDown(expense, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Income' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Income' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Income' }), { key: 'ArrowLeft' })
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Expense' }), { key: 'ArrowLeft' })
    expect(screen.getByRole('radio', { name: 'Refund' })).toHaveAttribute('aria-checked', 'true')
  })
})
