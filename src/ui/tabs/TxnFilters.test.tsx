import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import sheetStyles from '../components/Modal.module.css'
import { TxnFilters, type TxnFiltersProps } from './TxnFilters'

function baseProps(overrides: Partial<TxnFiltersProps> = {}): TxnFiltersProps {
  return {
    categories: [],
    flags: [],
    labels: [],
    accounts: [],
    query: '',
    status: 'all',
    categoryId: 'all',
    accountId: 'all',
    txnType: 'all',
    amountMin: '',
    amountMax: '',
    amountMinCents: null,
    amountMaxCents: null,
    dateScope: 'budgetMonth',
    customDateFrom: '',
    customDateTo: '',
    selectMode: false,
    canSelect: true,
    secondaryFilterCount: 0,
    hasActiveFilters: false,
    summary: <span>3 items</span>,
    onClearFilters: vi.fn(),
    onQuery: vi.fn(),
    onCategory: vi.fn(),
    flagId: 'all',
    onFlag: vi.fn(),
    labelIds: [],
    onLabelIds: vi.fn(),
    onAccount: vi.fn(),
    onStatus: vi.fn(),
    onTxnType: vi.fn(),
    onAmountMin: vi.fn(),
    onAmountMax: vi.fn(),
    onDateScope: vi.fn(),
    onCustomDateFrom: vi.fn(),
    onCustomDateTo: vi.fn(),
    onToggleSelectMode: vi.fn(),
    ...overrides,
  }
}

describe('TxnFilters', () => {
  it('answers a press on anything the selection locks with the reason', async () => {
    const user = userEvent.setup()
    const onLockedPress = vi.fn()
    const onQuery = vi.fn()
    render(
      <TxnFilters
        {...baseProps({
          selectMode: true,
          dateScope: 'last3Months',
          secondaryFilterCount: 1,
          hasActiveFilters: true,
          onLockedPress,
          onQuery,
        })}
      />,
    )

    const toggle = screen.getByRole('button', { name: /Filters/ })
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    await user.click(screen.getByRole('button', { name: /Dates: last 3 months/ }))
    await user.click(screen.getByRole('button', { name: 'Search is locked while rows are selected' }))

    expect(onLockedPress).toHaveBeenCalledTimes(3)
    expect(onQuery).not.toHaveBeenCalled()
  })

  it('covers the open filter panel while rows are selected', async () => {
    // The selects and date fields are disabled, and a disabled field never hears the tap.
    const user = userEvent.setup()
    const onLockedPress = vi.fn()
    const { rerender } = render(<TxnFilters {...baseProps({ onLockedPress })} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.queryByRole('button', { name: /Filters are locked/ })).not.toBeInTheDocument()

    rerender(<TxnFilters {...baseProps({ onLockedPress, selectMode: true })} />)
    await user.click(screen.getByRole('button', { name: 'Filters are locked while rows are selected' }))

    expect(onLockedPress).toHaveBeenCalledTimes(1)
  })

  it('leaves search and filters alone when nothing is selected', () => {
    render(<TxnFilters {...baseProps()} />)
    expect(screen.queryByRole('button', { name: /locked while rows are selected/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Filters/ })).not.toHaveAttribute('aria-disabled')
  })

  it('offers Cancel for a selection under way even without write access', () => {
    render(<TxnFilters {...baseProps({ selectMode: true, canSelect: false })} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('offers no Select without write access', () => {
    render(<TxnFilters {...baseProps({ canSelect: false })} />)
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument()
  })

  it('offers Cancel while selecting, except while a bulk action is running', () => {
    const { rerender } = render(<TxnFilters {...baseProps({ selectMode: true })} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()

    rerender(<TxnFilters {...baseProps({ selectMode: true, selectBusy: true })} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  })

  it('does not show a Clear filters button when nothing is filtered', () => {
    render(<TxnFilters {...baseProps()} />)
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument()
  })

  it('shows Clear filters with the active chips once a filter is active, and clears on click', async () => {
    const user = userEvent.setup()
    const onClearFilters = vi.fn()
    render(
      <TxnFilters
        {...baseProps({
          hasActiveFilters: true,
          secondaryFilterCount: 1,
          categoryId: 3,
          categories: [{ id: 3, name: 'Groceries', monthlyBudgetCents: 50000, sortOrder: 0, active: true }],
          onClearFilters,
        })}
      />,
    )

    const clearBtn = screen.getByRole('button', { name: 'Clear filters' })
    expect(clearBtn).toBeInTheDocument()
    await user.click(clearBtn)
    expect(onClearFilters).toHaveBeenCalledTimes(1)
  })

  it('shows the active-filter count badge and hides Clear filters in select mode', () => {
    render(
      <TxnFilters
        {...baseProps({
          hasActiveFilters: true,
          secondaryFilterCount: 2,
          selectMode: true,
        })}
      />,
    )
    expect(screen.getByLabelText('2 active filters')).toBeInTheDocument()
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument()
  })

  it('puts what is kept beside the list first, then Filters and Select together, then the totals, in the results bar', () => {
    render(<TxnFilters {...baseProps({ summary: <span>7 items</span>, shortcuts: <button>Plans</button> })} />)
    const bar = document.getElementById('txn-results')!
    const buttons = within(bar).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual(['Plans', 'Filters', 'Select'])
    const totals = within(bar).getByText('7 items')
    expect(buttons[2]!.compareDocumentPosition(totals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(buttons[1]!.parentElement).toBe(buttons[2]!.parentElement)
    expect(buttons[1]!.parentElement).not.toContainElement(totals)
  })

  it('marks the bar only while filters are narrowing the list', () => {
    const { rerender } = render(<TxnFilters {...baseProps()} />)
    expect(document.getElementById('txn-results')).not.toHaveAttribute('data-filtered')

    rerender(<TxnFilters {...baseProps({ hasActiveFilters: true, secondaryFilterCount: 1 })} />)
    expect(document.getElementById('txn-results')).toHaveAttribute('data-filtered', 'true')
  })

  it('opens the filter sheet on toggle click', async () => {
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps()} />)
    expect(screen.queryByRole('radiogroup', { name: 'Date scope' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument()
    // The control keeps its accessible name; the visible title above it is gone.
    expect(screen.getByRole('radiogroup', { name: 'Date scope' })).toBeInTheDocument()
    expect(screen.queryByText('Date scope')).not.toBeInTheDocument()
  })

  it('opens as a sheet that keeps the field being typed in on screen while a phone keyboard is up', async () => {
    // With two or one fields to a row the sheet is taller than what a keyboard leaves; without this the Minimum
    // amount went under the keys at 320 and 393px with text at 150%.
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps()} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.getByRole('dialog', { name: 'Filters' })).toHaveClass(sheetStyles.sheetTall!)
  })

  it('closes the filter sheet from its own Close button', async () => {
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps()} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    const sheet = screen.getByRole('dialog', { name: 'Filters' })

    await user.click(within(sheet).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument()
  })

  it('offers no label filter when there are no labels to filter by', async () => {
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps({ labels: [] })} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    expect(screen.queryByRole('button', { name: 'Labels' })).not.toBeInTheDocument()
  })

  it('picks up a label from the filter picker without closing it', async () => {
    const user = userEvent.setup()
    const onLabelIds = vi.fn()
    render(
      <TxnFilters
        {...baseProps({
          labels: [{ id: 10, name: 'Madrid trip', color: '#f59e0b', sortOrder: 0, active: true }],
          onLabelIds,
        })}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.click(screen.getByRole('button', { name: 'Labels' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose labels' })
    await user.click(within(dialog).getByRole('button', { name: /Madrid trip/ }))

    expect(onLabelIds).toHaveBeenCalledWith([10])
    expect(dialog).toBeInTheDocument()
  })

  it('shows a count on the trigger once more than one label is selected', async () => {
    const user = userEvent.setup()
    render(
      <TxnFilters
        {...baseProps({
          labels: [
            { id: 10, name: 'Madrid trip', color: '#f59e0b', sortOrder: 0, active: true },
            { id: 11, name: 'Moving', color: '#10b981', sortOrder: 1, active: true },
          ],
          labelIds: [10, 11],
        })}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    expect(screen.getByRole('button', { name: 'Labels (2)' })).toBeInTheDocument()
  })

  it('closes the label picker from its own Done button', async () => {
    const user = userEvent.setup()
    render(
      <TxnFilters
        {...baseProps({
          labels: [{ id: 10, name: 'Madrid trip', color: '#f59e0b', sortOrder: 0, active: true }],
        })}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.click(screen.getByRole('button', { name: 'Labels' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose labels' })
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    expect(screen.queryByRole('dialog', { name: 'Choose labels' })).not.toBeInTheDocument()
  })

  it('names the selected label on the trigger and unpicks it on a second click', async () => {
    const user = userEvent.setup()
    const onLabelIds = vi.fn()
    render(
      <TxnFilters
        {...baseProps({
          labels: [{ id: 10, name: 'Madrid trip', color: '#f59e0b', sortOrder: 0, active: true }],
          labelIds: [10],
          onLabelIds,
        })}
      />,
    )
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    expect(screen.getByRole('button', { name: 'Madrid trip' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Madrid trip' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose labels' })
    await user.click(within(dialog).getByRole('button', { name: /Madrid trip/ }))

    expect(onLabelIds).toHaveBeenCalledWith([])
  })

  it('passes what is typed in the amount boxes up as text', async () => {
    const user = userEvent.setup()
    const onAmountMin = vi.fn()
    const onAmountMax = vi.fn()
    render(<TxnFilters {...baseProps({ onAmountMin, onAmountMax })} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    await user.type(screen.getByRole('textbox', { name: 'Minimum amount' }), '5')
    await user.type(screen.getByRole('textbox', { name: 'Maximum amount' }), '9')

    expect(onAmountMin).toHaveBeenCalledWith('5')
    expect(onAmountMax).toHaveBeenCalledWith('9')
  })

  it('marks a box holding something that is not an amount, and one that is set', async () => {
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps({ amountMin: '250k', amountMax: '200', amountMaxCents: 20_000 })} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    expect(screen.getByRole('textbox', { name: 'Minimum amount' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: 'Maximum amount' })).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: /Up to 200 €/ })).toBeInTheDocument()
  })

  it('groups Min and Max as one Amount filter', async () => {
    const user = userEvent.setup()
    render(<TxnFilters {...baseProps()} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    const group = screen.getByRole('group', { name: 'Amount' })
    expect(
      within(group)
        .getAllByRole('textbox')
        .map((box) => box.getAttribute('aria-label')),
    ).toEqual(['Minimum amount', 'Maximum amount'])
  })
})
