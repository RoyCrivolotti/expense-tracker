import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SeedNameOption, SeedNames } from '../actions'
import NameChoice from './NameChoice'

const names: SeedNames = {
  options: [
    { description: 'Photo Vault', categoryId: 2, detail: 'Monthly, due 5 Nov' },
    { description: 'Shop lunch', categoryId: 1, detail: 'Eating out' },
    { description: 'Old name', categoryId: null, detail: '' },
  ],
  more: 0,
}

describe('the names offered in the add form', () => {
  it('shows each name as a button with its category or due day, in the order given', () => {
    render(<NameChoice names={names} onPick={vi.fn()} />)
    expect(screen.getByText('Names this could go under. A tap fills in the name and category.')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Names this could go under' })).toBeInTheDocument()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Photo Vault · Monthly, due 5 Nov',
      'Shop lunch · Eating out',
      'Old name',
    ])
    expect(screen.getByRole('button', { name: 'Fill in as Shop lunch, Eating out' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fill in as Old name' })).toBeInTheDocument()
  })

  it('hands the picked name over and does nothing else: no button submits a form', () => {
    const onPick = vi.fn<(option: SeedNameOption) => void>()
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <NameChoice names={{ ...names, more: 3 }} onPick={onPick} />
      </form>,
    )
    for (const button of screen.getAllByRole('button')) fireEvent.click(button)
    expect(onPick.mock.calls.map(([o]) => o)).toEqual(names.options)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('says how many more there are, and that button only moves to the description', () => {
    const onPick = vi.fn()
    render(
      <form>
        <label>
          Description
          <input defaultValue="Shop" />
        </label>
        <label>
          Category
          <input defaultValue="x" />
        </label>
        <NameChoice names={{ ...names, more: 2 }} onPick={onPick} />
      </form>,
    )
    fireEvent.click(screen.getByRole('button', { name: '2 more, go to the description to type one' }))
    expect(screen.getByDisplayValue('Shop')).toHaveFocus()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('has no such button when every name is shown, and does not fail outside a form', () => {
    const { unmount } = render(<NameChoice names={names} onPick={vi.fn()} />)
    expect(screen.queryByText(/more$/)).toBeNull()
    unmount()
    render(<NameChoice names={{ ...names, more: 1 }} onPick={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '1 more, go to the description to type one' }))
    expect(document.body).toHaveFocus()
  })
})
