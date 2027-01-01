import { cleanup, render, screen, within, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))
import type { Transaction } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import type { FormFields } from './transactionFormState'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import type { ExpenseActions } from '../actions'
import { Fields } from './TransactionFieldsForm'

function modelWith(overrides: Partial<ExpenseModel['dataset']> = {}): ExpenseModel {
  return {
    dataset: {
      flags: [],
      labels: [],
      attachments: [],
      categories: [
        { id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true },
        { id: 2, name: 'Old category', monthlyBudgetCents: 0, sortOrder: 1, active: false },
      ],
      accounts: [
        { id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true },
        { id: 2, name: 'Closed card', kind: 'credit', settlement: 'deferred', active: false },
      ],
      transactions: [],
      accountStatements: [],
      cashActuals: [],
      goalScenarios: [],
      installmentPlans: [],
      wealthAccounts: [],
      wealthCheckins: [],
      settings: defaultExpenseSettings(),
      ...overrides,
    },
    lookup: {
      category: () => undefined,
      account: () => undefined,
      categoryName: () => '',
      accountName: () => '',
      flag: () => undefined,
      label: () => undefined,
      attachments: () => [],
      attachmentCount: () => 0,
      installmentPlan: () => undefined,
      plansEmptiedBy: () => 0,
      settlementFor: () => undefined,
      settledBy: () => [],
    },
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: ['2026-07'],
  }
}

function baseForm(overrides: Partial<FormFields> = {}): FormFields {
  return {
    type: 'expense',
    outflow: false,
    amount: '10,00',
    description: '',
    categoryId: 1,
    accountId: 1,
    date: '2026-07-05',
    budgetMonth: '2026-07',
    notes: '',
    flagId: null,
    labelIds: [],
    ...overrides,
  }
}

function renderFields(
  form: FormFields,
  model: ExpenseModel,
  editing: Transaction | null = null,
  receiptTargetId: number | null = null,
  actions?: ExpenseActions,
) {
  render(
    <Fields
      form={form}
      set={vi.fn()}
      model={model}
      editing={editing}
      onAcceptSuggestion={vi.fn()}
      receiptTargetId={receiptTargetId}
      {...(actions ? { actions } : {})}
    />,
  )
}

describe('Fields category/account pickers', () => {
  it('excludes inactive categories and accounts for a new transaction pointed at active ones', () => {
    renderFields(baseForm(), modelWith())
    const categorySelect = screen.getByLabelText('Category')
    const accountSelect = screen.getByLabelText('Account')
    expect(within(categorySelect).queryByText('Old category')).toBeNull()
    expect(within(accountSelect).queryByText('Closed card')).toBeNull()
    expect(within(categorySelect).getByText('Groceries')).toBeTruthy()
    expect(within(accountSelect).getByText('Main debit')).toBeTruthy()
  })

  it('still offers the transaction being edited its own inactive category and account', () => {
    const editing: Transaction = {
      id: 5,
      date: '2026-07-05',
      budgetMonth: '2026-07',
      description: 'Old purchase',
      accountId: 2,
      categoryId: 2,
      type: 'expense',
      amountCents: 1000,
      status: 'posted',
      cancelled: false,
    }
    renderFields(baseForm({ categoryId: 2, accountId: 2 }), modelWith(), editing)
    const categorySelect = screen.getByLabelText<HTMLSelectElement>('Category')
    const accountSelect = screen.getByLabelText<HTMLSelectElement>('Account')
    expect(within(categorySelect).getByText('Old category (archived)')).toBeTruthy()
    expect(within(accountSelect).getByText('Closed card (archived)')).toBeTruthy()
    expect(categorySelect.value).toBe('2')
    expect(accountSelect.value).toBe('2')
  })

  it('keeps a fully-deleted (not just inactive) categoryId/accountId selectable via a placeholder, instead of silently dropping it', () => {
    const editing: Transaction = {
      id: 5,
      date: '2026-07-05',
      budgetMonth: '2026-07',
      description: 'Legacy purchase',
      accountId: 99,
      categoryId: 99,
      type: 'expense',
      amountCents: 1000,
      status: 'posted',
      cancelled: false,
    }
    renderFields(baseForm({ categoryId: 99, accountId: 99 }), modelWith(), editing)
    const categorySelect = screen.getByLabelText<HTMLSelectElement>('Category')
    const accountSelect = screen.getByLabelText<HTMLSelectElement>('Account')
    // Without this, the browser would silently display the first real option (e.g.
    // "Groceries") while form state still held 99 — submitting any unrelated field
    // edit would then send the stale, nonexistent id and the backend would reject it.
    expect(categorySelect.value).toBe('99')
    expect(accountSelect.value).toBe('99')
  })

  it('shows an inactive-category warning when the selected category is not active', () => {
    renderFields(baseForm({ categoryId: 2 }), modelWith())
    expect(screen.getByText('This category is inactive')).toBeTruthy()
  })

  it('does not show an inactive-category warning when the selected category is active', () => {
    renderFields(baseForm({ categoryId: 1 }), modelWith())
    expect(screen.queryByText('This category is inactive')).toBeNull()
  })

  it('shows an inactive-account warning when the selected account is not active', () => {
    renderFields(baseForm({ accountId: 2 }), modelWith())
    expect(screen.getByText('This account is inactive')).toBeTruthy()
  })

  it('does not show an inactive-account warning when the selected account is active', () => {
    renderFields(baseForm({ accountId: 1 }), modelWith())
    expect(screen.queryByText('This account is inactive')).toBeNull()
  })

  it('calls set when the category select changes', () => {
    const set = vi.fn()
    render(
      <Fields
        form={baseForm({ categoryId: 2 })}
        set={set}
        model={modelWith()}
        editing={null}
        onAcceptSuggestion={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } })
    expect(set).toHaveBeenCalledWith('categoryId', 1)
  })

  it('calls set when the account select changes', () => {
    const set = vi.fn()
    render(
      <Fields
        form={baseForm({ accountId: 2 })}
        set={set}
        model={modelWith()}
        editing={null}
        onAcceptSuggestion={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: '1' } })
    expect(set).toHaveBeenCalledWith('accountId', 1)
  })

  it('does not offer an inactive category/account that is not the currently selected one, even while editing', () => {
    const editing: Transaction = {
      id: 5,
      date: '2026-07-05',
      budgetMonth: '2026-07',
      description: 'Recent purchase',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 1000,
      status: 'posted',
      cancelled: false,
    }
    renderFields(baseForm({ categoryId: 1, accountId: 1 }), modelWith(), editing)
    const categorySelect = screen.getByLabelText('Category')
    const accountSelect = screen.getByLabelText('Account')
    expect(within(categorySelect).queryByText('Old category')).toBeNull()
    expect(within(accountSelect).queryByText('Closed card')).toBeNull()
  })
})

describe('Date/Budget month native-input overlay', () => {
  // See NativeDateOverlay in TransactionFields.tsx: the real input is kept for
  // its native picker/keyboard/accessible value but made invisible, and a
  // compact label we fully control is overlaid on top instead — because the
  // real input's own rendered text is the device locale's choice, not ours,
  // and on iOS Safari that text can be wider than a two-column row allows.

  it('shows a compact overlay label instead of the raw ISO value', () => {
    renderFields(baseForm({ date: '2026-07-05', budgetMonth: '2026-07' }), modelWith())
    expect(screen.getByText('5 Jul 2026')).toBeTruthy()
    expect(screen.getByText("Jul '26")).toBeTruthy()
  })

  it('still resolves the Date/Budget month inputs by their real value', () => {
    renderFields(baseForm({ date: '2026-07-05', budgetMonth: '2026-07' }), modelWith())
    expect(screen.getByDisplayValue<HTMLInputElement>('2026-07-05').type).toBe('date')
    expect(screen.getByDisplayValue<HTMLInputElement>('2026-07').type).toBe('month')
  })

  it("resolves cleanly by accessible name too, via NativeDateOverlay's own aria-label", () => {
    // Field renders these as `as="div"`, not a <label> — so there's no wrapping-label
    // textContent to pollute the accessible name the way there was before the caption
    // was pulled out of the click-to-open surface (see the next test).
    renderFields(baseForm({ date: '2026-07-05', budgetMonth: '2026-07' }), modelWith())
    expect(screen.getByLabelText<HTMLInputElement>('Date').value).toBe('2026-07-05')
    expect(screen.getByLabelText<HTMLInputElement>('Budget month').value).toBe('2026-07')
  })

  it('does not open the picker when the "Date"/"Budget month" caption is clicked — only the pill itself should', () => {
    // A <label> forwards a click anywhere in it (including caption text) to its
    // wrapped control — that's how "click a checkbox's label" works natively, and it
    // would otherwise turn "click the pill" into "click anywhere near the pill,
    // including the word above it". Field renders these two as `as="div"` specifically
    // to keep that forwarding from happening.
    const showPicker = vi.fn()
    Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { value: showPicker, configurable: true })
    try {
      renderFields(baseForm({ date: '2026-07-05', budgetMonth: '2026-07' }), modelWith())
      fireEvent.click(screen.getByText('Date'))
      fireEvent.click(screen.getByText('Budget month'))
      expect(showPicker).not.toHaveBeenCalled()
    } finally {
      delete (HTMLInputElement.prototype as { showPicker?: () => void }).showPicker
    }
  })

  it('updates only the date when the Date input changes, with no form around the fields to move the month', () => {
    const set = vi.fn()
    render(<Fields form={baseForm()} set={set} model={modelWith()} editing={null} onAcceptSuggestion={vi.fn()} />)
    fireEvent.change(screen.getByDisplayValue('2026-07-05'), { target: { value: '2026-09-10' } })
    expect(set).toHaveBeenCalledWith('date', '2026-09-10')
    expect(set).not.toHaveBeenCalledWith('budgetMonth', expect.anything())
  })

  it('updates only budgetMonth when the Budget month input changes', () => {
    const set = vi.fn()
    render(<Fields form={baseForm()} set={set} model={modelWith()} editing={null} onAcceptSuggestion={vi.fn()} />)
    fireEvent.change(screen.getByDisplayValue('2026-07'), { target: { value: '2026-11' } })
    expect(set).toHaveBeenCalledWith('budgetMonth', '2026-11')
    expect(set).not.toHaveBeenCalledWith('date', expect.anything())
  })
})

describe('Fields type selector', () => {
  it('offers Withdraw as an investment with the money going out', () => {
    const set = vi.fn()
    render(<Fields form={baseForm()} set={set} model={modelWith()} editing={null} onAcceptSuggestion={vi.fn()} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Withdraw' }))
    expect(set).toHaveBeenCalledWith('type', 'investment')
    expect(set).toHaveBeenCalledWith('outflow', true)

    set.mockClear()
    fireEvent.click(screen.getByRole('radio', { name: 'Invest' }))
    expect(set).toHaveBeenCalledWith('type', 'investment')
    expect(set).toHaveBeenCalledWith('outflow', false)
  })

  it('locks the category to the investments category for Invest and Withdraw, and explains Withdraw', () => {
    const set = vi.fn()
    const model = modelWith({
      categories: [
        { id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true },
        { id: 2, name: 'Investments', monthlyBudgetCents: 0, sortOrder: 1, active: true },
      ],
    })
    const { rerender } = render(
      <Fields form={baseForm({ categoryId: 1 })} set={set} model={model} editing={null} onAcceptSuggestion={vi.fn()} />,
    )
    expect(screen.getByLabelText('Category')).toBeEnabled()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Withdraw' }))
    expect(set).toHaveBeenCalledWith('categoryId', 2)

    rerender(
      <Fields
        form={baseForm({ type: 'investment', outflow: true, categoryId: 2 })}
        set={set}
        model={model}
        editing={null}
        onAcceptSuggestion={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Category')).toBeDisabled()
    expect(screen.getByLabelText('Category')).toHaveValue('2')
    expect(screen.getByText(/Investments always go here/)).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent(/Money taken out of your investments/)
  })

  it('leaves the category free for an investment when no investments category exists', () => {
    renderFields(baseForm({ type: 'investment' }), modelWith())
    expect(screen.getByLabelText('Category')).toBeEnabled()
    expect(screen.queryByText(/Investments always go here/)).not.toBeInTheDocument()
  })

  it('shows a negative investment as Withdraw, not Invest', () => {
    renderFields(baseForm({ type: 'investment', outflow: true }), modelWith())
    expect(screen.getByRole('radio', { name: 'Withdraw' }).className).toMatch(/typeActive/)
    expect(screen.getByRole('radio', { name: 'Invest' }).className).not.toMatch(/typeActive/)
  })
})

describe('Fields receipts, when the model reads receipt lists on request', () => {
  it('asks for the list of the transaction being edited, once', () => {
    const ensureReceipts = vi.fn()
    const model = { ...modelWith(), ensureReceipts }
    renderFields(baseForm(), model, null, 12)
    expect(ensureReceipts).toHaveBeenCalledTimes(1)
    expect(ensureReceipts).toHaveBeenCalledWith([12])
  })

  it('asks for nothing for a transaction that is not saved yet', () => {
    const ensureReceipts = vi.fn()
    renderFields(baseForm(), { ...modelWith(), ensureReceipts })
    expect(ensureReceipts).not.toHaveBeenCalled()
  })

  it('counts the receipts the transaction has, not only the list read, against the limit per transaction', () => {
    const model = modelWith()
    renderFields(baseForm(), model, null, 12, makeActions())
    expect(screen.getByRole('button', { name: 'Add receipt' })).toBeEnabled()
    cleanup()
    model.lookup.attachmentCount = () => 4
    renderFields(baseForm(), model, null, 12, makeActions())
    expect(screen.getByRole('button', { name: 'Limit reached' })).toBeDisabled()
  })
})
