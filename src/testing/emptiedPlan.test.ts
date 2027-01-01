/**
 * A card's plan goes with its last payment. The server does it in SQL; here are the two that copy it: the in-memory
 * repository and the docs capture source.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { NewInstallmentPlan, NewTransaction } from '../domain/data/dataSource'
import type { Account, InstallmentPlan, Transaction } from '../domain/types'
import { docsCaptureDataSource, loadDocsCaptureDataset } from '../data/docsCaptureDataSource'
import { inMemoryExpenseRepository } from './inMemoryExpenseRepository'
import { syntheticLedger } from './syntheticLedger'

const OWNER = 'owner@example.com'

const planOn = (
  account: Account | undefined,
  categoryId: number,
  totalCount: number,
): Omit<InstallmentPlan, 'id'> => ({
  description: 'Sofa',
  totalCount,
  amountCents: 3_333,
  accountId: account!.id,
  categoryId,
  type: 'expense',
  anchorBudgetMonth: '2026-05',
  startInstallmentIndex: 1,
  active: true,
})
const paymentOn = (
  plan: InstallmentPlan,
  installmentIndex: number,
  cancelled = false,
): NewTransaction => ({
  date: `2026-0${4 + installmentIndex}-04`,
  budgetMonth: `2026-0${4 + installmentIndex}`,
  description: plan.description,
  accountId: plan.accountId,
  categoryId: plan.categoryId,
  type: plan.type,
  amountCents: plan.amountCents,
  cancelled,
  planId: plan.id,
  installmentIndex,
})
const settling = (
  accounts: readonly Account[],
  settlement: Account['settlement'],
) => accounts.find((a) => a.settlement === settlement)

interface Case {
  plan: string
  settlement: Account['settlement']
  payments: number
  /** The numbers of those that are cancelled. The server fills a plan in as if they were not there. */
  cancelled?: number[]
  stays: boolean
}
const CASES: Case[] = [
  { plan: 'a card plan with one payment', settlement: 'deferred', payments: 1, stays: false },
  { plan: 'a card plan with two', settlement: 'deferred', payments: 2, stays: true },
  {
    plan: 'a card plan with two, the other cancelled',
    settlement: 'deferred',
    payments: 2,
    cancelled: [2],
    stays: false,
  },
  {
    plan: 'a card plan with three, one other cancelled',
    settlement: 'deferred',
    payments: 3,
    cancelled: [2],
    stays: true,
  },
  {
    plan: 'a card plan with one, itself cancelled',
    settlement: 'deferred',
    payments: 1,
    cancelled: [1],
    stays: false,
  },
  {
    plan: 'a debit plan with two, the other cancelled',
    settlement: 'immediate',
    payments: 2,
    cancelled: [2],
    stays: true,
  },
  { plan: 'a debit plan with one', settlement: 'immediate', payments: 1, stays: true },
  { plan: 'a debit plan with two', settlement: 'immediate', payments: 2, stays: true },
]

/** A source that saves, as the two in memory do, and how to read its plans. */
interface Saving {
  createPlan: (plan: NewInstallmentPlan) => Promise<InstallmentPlan>
  add: (row: NewTransaction) => Promise<Transaction>
  plans: () => Promise<InstallmentPlan[]>
  rows: () => Promise<Transaction[]>
  replan: (
    id: number,
    seenPlanId: number,
    plan: NewInstallmentPlan,
  ) => Promise<unknown>
  accounts: readonly Account[]
  categoryId: number
}

function repository(): Saving {
  const reference = syntheticLedger({ months: 1, perMonth: 0, endMonth: '2026-01' })
  const repo = inMemoryExpenseRepository(reference, OWNER)
  return {
    createPlan: (plan) => repo.createInstallmentPlan(OWNER, plan),
    add: (row) => repo.insertTransaction(OWNER, row),
    plans: async () => (await repo.loadDataset(OWNER)).installmentPlans,
    rows: async () => (await repo.loadDataset(OWNER)).transactions,
    replan: (
      id,
      seenPlanId,
      plan,
    ) => repo.addPlanToTransaction(OWNER, id, { payment: {}, plan, seenPlanId }),
    accounts: reference.accounts,
    categoryId: reference.categories[0]!.id,
  }
}

async function docsCapture(): Promise<Saving> {
  const dataset = await loadDocsCaptureDataset()
  const source = docsCaptureDataSource as Required<typeof docsCaptureDataSource>
  return {
    createPlan: (plan) => source.createInstallmentPlan(plan),
    // A payment is added uncancelled here, whatever it says.
    add: async (row) => {
      const { id } = await source.createTransaction(row)
      return source.updateTransaction(id, { cancelled: row.cancelled })
    },
    plans: async () => (await source.readReferencePart()).reference.installmentPlans,
    rows: async () => (await source.readMonthsPart({ from: '2026-05', to: '2026-07' })).transactions,
    replan: (
      id,
      seenPlanId,
      plan,
    ) => source.addPlanToTransaction(id, { payment: {}, plan, seenPlanId }),
    accounts: dataset.accounts,
    categoryId: dataset.categories[0]!.id,
  }
}

const TAKING: [
  string,
  (
    on: Saving,
    id: number,
    plan: InstallmentPlan,
  ) => Promise<unknown>,
][] = [
  [
    'given a new plan',
    (
      on,
      id,
      { id: seenPlanId, ...plan },
    ) => on.replan(id, seenPlanId, { ...plan, totalCount: 9 }),
  ],
]

describe.each<[string, () => Saving | Promise<Saving>]>([
  ['the in-memory repository', repository],
  ['the docs capture source', docsCapture],
])('%s', (_name, open) => {
  let on: Saving
  beforeEach(async () => {
    on = await open()
  })

  it.each(TAKING.flatMap(([how, take]) => CASES.map((c) => ({ how, take, ...c }))))(
    '$plan, one $how: stays $stays',
    async ({ take, settlement, payments, cancelled = [], stays }) => {
      const other = await on.createPlan(planOn(settling(on.accounts, 'deferred'), on.categoryId, 6))
      const plan = await on.createPlan(planOn(settling(on.accounts, settlement), on.categoryId, 3))
      const rows: Transaction[] = []
      for (let i = 1; i <= payments; i += 1) rows.push(await on.add(paymentOn(plan, i, cancelled.includes(i))))
      await take(on, rows[0]!.id, plan)
      const left = (await on.plans()).map((p) => p.id)
      expect(left.includes(plan.id)).toBe(stays)
      // One that had no payment before the write is no business of it.
      expect(left).toContain(other.id)
      // A payment left behind is on the plan for as long as there is one.
      const ids = rows.slice(1).map((row) => row.id)
      const behind = (await on.rows()).filter((row) => ids.includes(row.id))
      expect(behind.map((row) => row.planId === plan.id)).toEqual(ids.map(() => stays))
    },
  )
})
