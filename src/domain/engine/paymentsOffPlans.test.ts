import { expect, it } from 'vitest'
import type { Account, InstallmentPlan, StoredTransaction } from '../types'
import { withPaymentsOff } from './paymentsOffPlans'

const CARD: Account = { id: 1, name: 'Card', kind: 'credit', settlement: 'deferred', active: true }
const plan: InstallmentPlan = {
  id: 7,
  description: 'Sofa',
  totalCount: 6,
  amountCents: 2_000,
  accountId: CARD.id,
  categoryId: 1,
  type: 'expense',
  anchorBudgetMonth: '2026-03',
  startInstallmentIndex: 1,
  active: true,
}
const payment = (n: number): StoredTransaction => ({
  id: n,
  date: `2026-0${n + 2}-04`,
  budgetMonth: `2026-0${n + 2}`,
  description: 'Sofa',
  accountId: CARD.id,
  categoryId: 1,
  type: 'expense',
  amountCents: 2_000,
  cancelled: false,
  planId: plan.id,
  installmentIndex: n,
})

it.each<[string, number[][], number | undefined]>([
  ['none', [], undefined],
  ['the newest', [[4]], 4],
  ['the newest, then an earlier one', [[4], [2]], 4],
  ['an earlier one, then the newest', [[2], [4]], 4],
  ['two at once, then an earlier one', [[2, 3], [1]], 3],
  ['the newest, then the next newest', [[4], [3]], 4],
])('a plan keeps the highest number it lost: %s', (_which, writes, through) => {
  const start = { plans: [plan], transactions: [1, 2, 3, 4].map(payment) }
  const end = writes.reduce(
    ({ plans, transactions }, ids) =>
      withPaymentsOff(
        plans,
        [CARD],
        transactions,
        transactions.filter((t) => !ids.includes(t.id)),
      ),
    start,
  )
  expect(end.plans.map((p) => p.createdThrough)).toEqual([through])
})
