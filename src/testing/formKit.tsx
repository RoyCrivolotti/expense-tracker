/**
 * The add/edit form in its modal, for tests about its date and budget month: a one-account, one-category model with the
 * budget start day given, and helpers that read and type into the two fields. A test that types needs the native fields
 * (`vi.mock('#src/ui/hooks/isNativeDatePicker', ...)`), which take a value the popovers do not.
 */
import { fireEvent, render, within } from '@testing-library/react'
import { vi } from 'vitest'
import type { ExpenseDataset, Transaction } from '#src/types.ts'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import type { ExpenseActions, TransactionSeed } from '#src/ui/actions.ts'
import { MoneyFormatProvider } from '#src/ui/hooks/MoneyFormatProvider.tsx'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { TransactionModal } from '#src/ui/components/TransactionModal.tsx'
import { makeActions } from './makeActions'

export function formModel(rolloverDay = 1): ExpenseModel {
  const dataset: ExpenseDataset = {
    flags: [],
    labels: [],
    attachments: [],
    categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    accounts: [{ id: 1, name: 'Cash', kind: 'debit', settlement: 'immediate', active: true }],
    transactions: [],
    accountStatements: [],
    cashActuals: [],
    goalScenarios: [],
    installmentPlans: [],
    wealthAccounts: [],
    wealthCheckins: [],
    settings: { ...defaultExpenseSettings(), defaultAccountId: 1, budgetRolloverDay: rolloverDay },
  }
  return {
    dataset,
    lookup: {
      category: () => undefined,
      account: (id) => dataset.accounts.find((a) => a.id === id),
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
    months: [],
  }
}

export function openForm({
  seed,
  editing = null,
  rolloverDay = 1,
  actions = makeActions(),
}: { seed?: TransactionSeed; editing?: Transaction | null; rolloverDay?: number; actions?: ExpenseActions } = {}) {
  const { container } = render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <TransactionModal
        model={formModel(rolloverDay)}
        actions={actions}
        editing={editing}
        seed={seed}
        onClose={vi.fn()}
      />
    </MoneyFormatProvider>,
  )
  const form = within(container.ownerDocument.querySelector('form')!)
  return {
    actions,
    form,
    date: () => form.getByLabelText<HTMLInputElement>('Date').value,
    month: () => form.getByLabelText<HTMLInputElement>('Budget month').value,
    setDate: (value: string) => fireEvent.change(form.getByLabelText('Date'), { target: { value } }),
    setMonth: (value: string) => fireEvent.change(form.getByLabelText('Budget month'), { target: { value } }),
    note: () => form.queryAllByRole('note').find((n) => /^Budget month moved to/.test(n.textContent ?? '')) ?? null,
  }
}
