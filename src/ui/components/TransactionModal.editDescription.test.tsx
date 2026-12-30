import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDescriptionIndex, type DescriptionIndex } from '#src/data/descriptionIndex.ts'
import { makeAttachment, makeFlag, makeLabel, makeTransaction } from '#src/testing/factories.ts'
import { formModel } from '#src/testing/formKit.tsx'
import { memorySource } from '#src/testing/ledgerSource.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import type { InstallmentPlan, Transaction } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { BROWSER_LOCALE, withOlderDescriptions } from '../ledgerDescriptions'
import { TransactionModal } from './TransactionModal'

/** The row being corrected. Everything about it differs from the suggestion's own row. */
const row = makeTransaction({
  id: 7,
  description: 'Corner shop',
  date: '2026-07-05',
  budgetMonth: '2026-08',
  categoryId: 1,
  accountId: 1,
  type: 'expense',
  amountCents: 1234,
  notes: 'With a note',
  flagId: 1,
  labelIds: [3],
})
const other = makeTransaction({
  id: 8,
  description: 'Corner bakery',
  date: '2026-07-04',
  categoryId: 2,
  accountId: 2,
  type: 'refund',
  amountCents: -500,
})

function modelOf(
  rows: Transaction[],
  over: { index?: DescriptionIndex; plan?: InstallmentPlan } = {},
): ExpenseModel {
  const base = formModel()
  const dataset = {
    ...base.dataset,
    transactions: rows,
    categories: [
      { id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true },
      { id: 2, name: 'Dining', monthlyBudgetCents: 0, sortOrder: 1, active: true },
    ],
    accounts: [
      { id: 1, name: 'Cash', kind: 'debit' as const, settlement: 'immediate' as const, active: true },
      { id: 2, name: 'Bank', kind: 'debit' as const, settlement: 'immediate' as const, active: true },
    ],
    flags: [makeFlag()],
    labels: [makeLabel({ id: 3 })],
    attachments: [makeAttachment({ transactionId: 7 })],
    installmentPlans: over.plan ? [over.plan] : [],
  }
  return {
    ...base,
    dataset,
    lookup: { ...base.lookup, installmentPlan: (id) => (over.plan?.id === id ? over.plan : undefined) },
    descriptionIndex: over.index ?? buildDescriptionIndex(rows),
  }
}

function open(
  editing: Transaction | null,
  model = modelOf([row, other]),
) {
  const actions = makeActions()
  const onClose = vi.fn()
  const view = render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <TransactionModal model={model} actions={actions} editing={editing} onClose={onClose} />
    </MoneyFormatProvider>,
  )
  const form = within(view.container.querySelector('form')!)
  const box = () => form.getByRole<HTMLInputElement>('combobox', { name: /^Description/ })
  return { ...view, actions, onClose, form, box, user: userEvent.setup() }
}

const listed = () => screen.queryAllByRole('option', { name: /^Corner/ }).map((o) => o.textContent)
const list = () => screen.queryByRole('listbox')

/** What saving sends after `change` was made to the description of `editing`. */
async function savedAfter(
  editing: Transaction,
  model: ExpenseModel,
  change: (o: ReturnType<typeof open>) => Promise<void>,
) {
  const opened = open(editing, model)
  await change(opened)
  await opened.user.click(opened.form.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(opened.actions.updateTransaction).toHaveBeenCalledTimes(1))
  expect(opened.actions.setTransactionLabels).not.toHaveBeenCalled()
  const sent = vi.mocked(opened.actions.updateTransaction).mock.calls[0]
  opened.unmount()
  return sent
}

const typeWhole = async ({ user, box }: ReturnType<typeof open>) => {
  await user.clear(box())
  await user.type(box(), 'Corner bakery')
}
const pickFromList = async ({ user, box }: ReturnType<typeof open>) => {
  await user.clear(box())
  await user.type(box(), 'corn')
  await user.click(screen.getByRole('option', { name: 'Corner bakery' }))
}

afterEach(() => vi.useRealTimers())

describe('a suggestion picked while editing a transaction', () => {
  const plan: InstallmentPlan = {
    id: 9,
    description: 'Corner shop',
    totalCount: 10,
    amountCents: 1234,
    accountId: 1,
    categoryId: 1,
    type: 'expense',
    anchorBudgetMonth: '2026-07',
    startInstallmentIndex: 1,
    active: true,
  }

  it('changes the description and leaves every other field as it was', async () => {
    const opened = open(row)
    await pickFromList(opened)

    expect(opened.box()).toHaveValue('Corner bakery')
    expect(list()).toBeNull()
    expect(opened.form.getByLabelText('Category')).toHaveValue('1')
    expect(opened.form.getByLabelText('Account')).toHaveValue('1')
    expect(opened.onClose).not.toHaveBeenCalled()

    await opened.user.click(opened.form.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(opened.actions.updateTransaction).toHaveBeenCalledTimes(1))
    expect(vi.mocked(opened.actions.updateTransaction).mock.calls[0]!.slice(0, 2)).toEqual([
      7,
      expect.objectContaining({
        description: 'Corner bakery',
        type: 'expense',
        categoryId: 1,
        accountId: 1,
        amountCents: 1234,
        date: '2026-07-05',
        budgetMonth: '2026-08',
        notes: 'With a note',
        flagId: 1,
      }),
    ])
    expect(opened.actions.setTransactionLabels).not.toHaveBeenCalled()
    expect(opened.actions.uploadAttachment).not.toHaveBeenCalled()
    expect(opened.actions.deleteAttachment).not.toHaveBeenCalled()
  })

  it.each([
    ['a plain payment', row],
    ['a forecast row', { ...row, status: 'forecast' as const }],
    ['a row of an installment plan', { ...row, planId: 9, installmentNumber: 2 } as Transaction],
  ])('saves %s exactly as the same text typed by hand does', async (_what, editing) => {
    const model = modelOf([editing, other], { plan })
    const typed = await savedAfter(editing, model, typeWhole)
    const picked = await savedAfter(editing, model, pickFromList)
    expect(picked).toEqual(typed)
    expect(picked![1]).toMatchObject({ description: 'Corner bakery' })
  })

  it('counts as a change for the discard question', async () => {
    const { user, box, onClose, ...opened } = open(row)
    await pickFromList({ user, box, onClose, ...opened })
    await user.keyboard('{Escape}')
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('has no clear button in its box, as before', async () => {
    const { user, box } = open(row)
    await user.type(box(), ' b')
    expect(screen.queryByRole('button', { name: 'Clear description' })).toBeNull()
  })
})

describe('when the list of the edit form shows', () => {
  it('is not on opening, nor when the box is focused or clicked, only once something is typed', async () => {
    const { user, box } = open(row)
    expect(list()).toBeNull()
    await user.click(box())
    expect(box()).toHaveFocus()
    expect(list()).toBeNull()
    await user.clear(box())
    await user.type(box(), 'c')
    expect(listed()).toEqual(['Corner shop', 'Corner bakery'])
  })

  it('never offers what the box already holds', async () => {
    const { user, box } = open(row)
    await user.type(box(), '{Backspace}')
    expect(listed()).toEqual(['Corner shop'])
    await user.type(box(), 'p')
    expect(box()).toHaveValue('Corner shop')
    expect(list()).toBeNull()
    await user.type(box(), ' ')
    expect(list()).toBeNull()
  })

  it('comes back when typing goes on after a pick or after Escape', async () => {
    const opened = open(row)
    await pickFromList(opened)
    await opened.user.type(opened.box(), '{Backspace}')
    expect(listed()).toEqual(['Corner bakery'])
    await opened.user.keyboard('{Escape}')
    expect(list()).toBeNull()
    await opened.user.type(opened.box(), '{Backspace}')
    expect(listed()).toEqual(['Corner bakery'])
  })

  it('is gone after a pick, though another description goes on from the one picked', async () => {
    const longer = makeTransaction({ id: 9, description: 'Corner bakery two', date: '2026-07-03', categoryId: 2 })
    const opened = open(row, modelOf([row, other, longer]))
    await pickFromList(opened)
    expect(opened.box()).toHaveValue('Corner bakery')
    expect(opened.box()).toHaveFocus()
    expect(list()).toBeNull()
  })

  it('asks the server for older descriptions only once something is typed, and offers them', async () => {
    const older = makeTransaction({ id: 1, description: 'Corner florist', date: '2025-01-05', categoryId: 2 })
    const source = memorySource({ ...modelOf([older]).dataset })
    const index = withOlderDescriptions(buildDescriptionIndex([row, other]), source, {
      before: '2026-01',
      locale: BROWSER_LOCALE,
    })
    const { user, box, form } = open(row, modelOf([row, other], { index }))
    await user.click(box())
    // Longer than the pause after which a window's index reads the server.
    await act(() => new Promise((r) => setTimeout(r, 300)))
    expect(source.calls).toEqual([])

    await user.clear(box())
    await user.type(box(), 'corner')
    await user.click(await screen.findByRole('option', { name: 'Corner florist' }))
    expect(box()).toHaveValue('Corner florist')
    expect(form.getByLabelText('Category')).toHaveValue('1')
  })
})

describe('the keys of the edit form’s list', () => {
  it('pick the highlighted suggestion with Enter without saving, and Enter then saves as it always has', async () => {
    const { user, box, actions, onClose } = open(row)
    await user.clear(box())
    await user.type(box(), 'corn')
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(box()).toHaveValue('Corner bakery')
    expect(actions.updateTransaction).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await user.keyboard('{Enter}')
    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledTimes(1))
  })

  it('close only the list with Escape, and a second Escape asks about the unsaved text', async () => {
    const { user, box, onClose } = open(row)
    await user.type(box(), '{Backspace}')
    expect(list()).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(list()).toBeNull()
    expect(screen.queryByText('Discard unsaved changes?')).toBeNull()
    expect(box()).toHaveValue('Corner sho')

    await user.keyboard('{Escape}')
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('close the sheet with the first Escape when no list is open', async () => {
    const { user, box, onClose } = open(row)
    await user.click(box())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})

describe('the new-transaction form', () => {
  it('fits its list to the room there is, as the edit form does', async () => {
    const { user, box } = open(null)
    await user.type(box(), 'corn')
    expect(list()!.style.maxHeight).not.toBe('')
  })

  it('closes only the list with Escape, and a second Escape asks about what was typed', async () => {
    const { user, box, onClose } = open(null)
    await user.type(box(), 'corn')
    expect(list()).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(list()).toBeNull()
    expect(screen.queryByText('Discard unsaved changes?')).toBeNull()

    await user.keyboard('{Escape}')
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('asks from the Close button at once, with the list open', async () => {
    const { user, box } = open(null)
    await user.type(box(), 'corn')
    expect(list()).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
  })

  it('offers suggestions again when typing goes on after Escape', async () => {
    const { user, box } = open(null)
    await user.type(box(), 'corn')
    await user.keyboard('{Escape}')
    await user.type(box(), 'er b')
    expect(listed()).toEqual(['Corner bakery'])
  })

  it('names its box by the caption alone while the list is open', async () => {
    const { user, box } = open(null)
    await user.type(box(), 'corn')
    expect(list()).not.toBeNull()
    expect(box()).toHaveAccessibleName('Description')
  })

  it('still opens its list on focus and takes the category and account of the suggestion', async () => {
    const { user, box, form } = open(null)
    await user.type(box(), 'Corner bakery')
    expect(listed()).toEqual(['Corner bakery'])
    await user.tab()
    await waitFor(() => expect(list()).toBeNull())
    await user.click(box())
    await user.click(screen.getByRole('option', { name: 'Corner bakery' }))
    expect(form.getByLabelText('Category')).toHaveValue('2')
    expect(form.getByLabelText('Account')).toHaveValue('2')
  })
})
