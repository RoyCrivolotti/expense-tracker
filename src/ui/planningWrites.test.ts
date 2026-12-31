import { expect, it, vi } from 'vitest'
import type { ExpenseDataSource, NewInstallmentPlan } from '../data/dataSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import type { ExpenseDataset } from '../types'
import { planningWrites } from './planningWrites'

const plan: NewInstallmentPlan = {
  description: 'Sofa',
  totalCount: 6,
  amountCents: 4321,
  accountId: 3,
  categoryId: 4,
  type: 'expense',
  anchorBudgetMonth: '2026-03',
  startInstallmentIndex: 2,
  active: true,
}

it('sends a plan with the key of its form, and lists it once when it is answered twice', async () => {
  let shown: ExpenseDataset = syntheticLedger({ months: 2, perMonth: 3, seed: 1 })
  const createInstallmentPlan = vi.fn().mockResolvedValue({ ...plan, id: 900 })
  const source: Partial<ExpenseDataSource> = { createInstallmentPlan }
  const actions = planningWrites(source as ExpenseDataSource, (patch) => (shown = patch(shown)))
  await actions.createInstallmentPlan(plan, 'key-of-this-press')
  await actions.createInstallmentPlan(plan, 'key-of-this-press')
  expect(createInstallmentPlan).toHaveBeenLastCalledWith(plan, 'key-of-this-press')
  expect(shown.installmentPlans.filter((p) => p.id === 900)).toHaveLength(1)
})
