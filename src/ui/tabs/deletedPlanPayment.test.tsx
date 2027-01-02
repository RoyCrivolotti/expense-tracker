/** What a plan offers once its newest payment was deleted: that month as due again, and the right number for the next. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import type { Account, InstallmentPlan } from '#src/types.ts'
import { InstallmentStep } from '../components/InstallmentStep'
import { patchAfterBulkDelete, patchAfterTransactionDelete } from '../datasetPatches'
import { buildLookup } from '../format'
import { InstallmentsCard } from './InstallmentsCard'

const ACCOUNTS: Account[] = [
  { id: 1, name: 'Card', kind: 'credit', settlement: 'deferred', active: true },
  { id: 2, name: 'Bank', kind: 'debit', settlement: 'immediate', active: true },
]
const PLAN: InstallmentPlan = {
  id: 7,
  description: 'Sofa',
  totalCount: 5,
  amountCents: 2_000,
  accountId: 1,
  categoryId: 1,
  type: 'expense',
  anchorBudgetMonth: '2026-03',
  startInstallmentIndex: 1,
  dueDayOfMonth: 4,
  active: true,
}

/** The page with payments 1, 2 and 3, of March to May, before any is deleted. */
function pageWith(accountId: number) {
  const plan = { ...PLAN, accountId }
  return makeDataset({
    accounts: ACCOUNTS,
    installmentPlans: [plan],
    transactions: [1, 2, 3].map((n) =>
      makeTransaction({
        id: n,
        accountId,
        planId: plan.id,
        installmentIndex: n,
        budgetMonth: `2026-0${n + 2}`,
        date: `2026-0${n + 2}-04`,
      }),
    ),
  })
}
const modelOf = (dataset: ReturnType<typeof pageWith>) => ({
  dataset,
  lookup: buildLookup(dataset),
  descriptionIndex: { search: () => [], resolve: () => undefined },
  months: ['2026-05'],
})

it.each([
  ['a card', 1],
  ['a debit account', 2],
])('offers the deleted payment again on %s', async (_what, accountId) => {
  const actions = makeActions()
  const model = modelOf(patchAfterTransactionDelete(pageWith(accountId), 3))
  render(<InstallmentsCard model={model} actions={actions} month="2026-05" />)
  expect(screen.getByText('Due 4 May')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Log installment payment for Sofa' }))
  expect(actions.onAdd).toHaveBeenCalledWith(
    expect.objectContaining({ planId: 7, installmentIndex: 3, budgetMonth: '2026-05', date: '2026-05-04' }),
  )
})

it.each<[string, number, number[], string, string]>([
  ['the next one, none deleted, on a card', 1, [], '2026-06', '4'],
  ['the deleted one, in its month, on a card', 1, [3], '2026-05', '3'],
  ['the one after it, in the next month, on a card', 1, [3], '2026-06', '4'],
  ['the earlier of two deleted, in its month, on a card', 1, [2, 3], '2026-04', '2'],
  ['the one after two deleted, in the next month, on a card', 1, [2, 3], '2026-06', '4'],
  ['the next one, in any month, on a debit account', 2, [3], '2026-06', '3'],
])('numbers a payment put on the plan as %s', async (_what, accountId, ids, budgetMonth, number) => {
  const set = vi.fn()
  render(
    <InstallmentStep
      model={modelOf(patchAfterBulkDelete(pageWith(accountId), ids))}
      editing={null}
      draft={{ mode: 'none', totalCount: '', installmentIndex: '', planId: null }}
      set={set}
      amountCents={2_000}
      budgetMonth={budgetMonth}
    />,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Existing plan' }))
  expect(set).toHaveBeenCalledWith('installmentIndex', number)
})
