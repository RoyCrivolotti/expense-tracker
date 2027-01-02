/**
 * A card's plan goes with its last payment, and until then keeps the number of each one that leaves it. The server does it
 * in SQL; here are the three places that copy it: what the page shows before it has read again, the in-memory repository
 * and the docs capture source.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { NewInstallmentPlan, NewTransaction } from '../domain/data/dataSource'
import type { Account, ExpenseDataset, InstallmentPlan, Transaction } from '../domain/types'
import { docsCaptureDataSource, loadDocsCaptureDataset } from '../data/docsCaptureDataSource'
import { cascadeOf } from '../data/ledgerCascade'
import { patchAfterBulkDelete, patchAfterTransactionDelete, patchAfterTransactionUpdate } from '../ui/datasetPatches'
import { makeDataset, makeTransaction } from './factories'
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
  /** The number that the plan keeps, of its first payment, which is the one that leaves it. */
  through?: number
  /** What the page then does: it reads the ledger again when a plan has gone, in case the server kept it. */
  cascade: 'deleted' | null
}
const CASES: Case[] = [
  {
    plan: 'a card plan with one payment',
    settlement: 'deferred',
    payments: 1,
    stays: false,
    cascade: 'deleted',
  },
  {
    plan: 'a card plan with two',
    settlement: 'deferred',
    payments: 2,
    stays: true,
    through: 1,
    cascade: null,
  },
  {
    plan: 'a card plan with two, the other cancelled',
    settlement: 'deferred',
    payments: 2,
    cancelled: [2],
    stays: false,
    cascade: 'deleted',
  },
  {
    plan: 'a card plan with three, one other cancelled',
    settlement: 'deferred',
    payments: 3,
    cancelled: [2],
    stays: true,
    through: 1,
    cascade: null,
  },
  {
    plan: 'a card plan with one, itself cancelled',
    settlement: 'deferred',
    payments: 1,
    cancelled: [1],
    stays: false,
    cascade: 'deleted',
  },
  {
    plan: 'a debit plan with two, the other cancelled',
    settlement: 'immediate',
    payments: 2,
    cancelled: [2],
    stays: true,
    cascade: null,
  },
  {
    plan: 'a debit plan with one',
    settlement: 'immediate',
    payments: 1,
    stays: true,
    cascade: null,
  },
  {
    plan: 'a debit plan with two',
    settlement: 'immediate',
    payments: 2,
    stays: true,
    cascade: null,
  },
]

/** A source that saves, as the two in memory do, and how to read its plans. */
interface Saving {
  createPlan: (plan: NewInstallmentPlan) => Promise<InstallmentPlan>
  add: (row: NewTransaction) => Promise<Transaction>
  takeOff: (id: number) => Promise<unknown>
  remove: (id: number) => Promise<unknown>
  removeMany: (ids: number[]) => Promise<unknown>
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
  const reference = syntheticLedger({
    months: 1,
    perMonth: 0,
    endMonth: '2026-01',
  })
  const repo = inMemoryExpenseRepository(reference, OWNER)
  return {
    createPlan: (plan) => repo.createInstallmentPlan(OWNER, plan),
    add: (row) => repo.insertTransaction(OWNER, row),
    takeOff: (id) => repo.updateTransaction(OWNER, id, { planId: null }),
    remove: (id) => repo.deleteTransaction(OWNER, id),
    removeMany: (ids) => repo.deleteTransactions(OWNER, ids),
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
    takeOff: (id) => source.updateTransaction(id, { planId: null }),
    remove: (id) => source.deleteTransaction(id),
    removeMany: (ids) => source.deleteTransactions(ids),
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
  [
    'taken off it',
    (
      on,
      id,
    ) => on.takeOff(id),
  ],
  [
    'deleted',
    (
      on,
      id,
    ) => on.remove(id),
  ],
  [
    'deleted in a selection',
    (
      on,
      id,
    ) => on.removeMany([id]),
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
    async ({ take, settlement, payments, cancelled = [], stays, through }) => {
      const other = await on.createPlan(planOn(settling(on.accounts, 'deferred'), on.categoryId, 6))
      const plan = await on.createPlan(planOn(settling(on.accounts, settlement), on.categoryId, 3))
      const rows: Transaction[] = []
      for (let i = 1; i <= payments; i += 1) rows.push(await on.add(paymentOn(plan, i, cancelled.includes(i))))
      await take(on, rows[0]!.id, plan)
      const plans = await on.plans()
      expect(plans.filter((p) => p.createdThrough !== undefined).map((p) => [p.id, p.createdThrough])).toEqual(
        [through].filter((n) => n !== undefined).map((n) => [plan.id, n]),
      )
      const left = plans.map((p) => p.id)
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

describe('what the page shows before it has read again', () => {
  const accounts: Account[] = [
    {
      id: 1,
      name: 'Main',
      kind: 'debit',
      settlement: 'immediate',
      active: true,
    },
    {
      id: 2,
      name: 'Card',
      kind: 'credit',
      settlement: 'deferred',
      active: true,
    },
  ]
  const WRITES: [
    string,
    (
      d: ExpenseDataset,
      row: Transaction,
    ) => ExpenseDataset,
  ][] = [
    [
      'taken off it',
      (
        d,
        { planId: _plan, installmentIndex: _index, ...row },
      ) => patchAfterTransactionUpdate(d, row),
    ],
    [
      'moved to another',
      (
        d,
        row,
      ) =>
        patchAfterTransactionUpdate(d, {
          ...row,
          planId: 8,
          installmentIndex: 4,
        }),
    ],
    [
      'deleted',
      (
        d,
        row,
      ) => patchAfterTransactionDelete(d, row.id),
    ],
    [
      'deleted in a selection',
      (
        d,
        row,
      ) => patchAfterBulkDelete(d, [row.id]),
    ],
  ]

  it.each(WRITES.flatMap(([how, write]) => CASES.map((c) => ({ how, write, ...c }))))(
    '$plan, one $how: stays $stays',
    ({ write, settlement, payments, cancelled = [], stays, through, cascade }) => {
      const plan = { ...planOn(settling(accounts, settlement), 1, 3), id: 7 }
      const other = { ...planOn(accounts[1], 1, 6), id: 8 }
      const rows = Array.from({ length: payments }, (_, i) =>
        makeTransaction({
          ...(paymentOn(plan, i + 1, cancelled.includes(i + 1)) as Partial<Transaction>),
          id: 100 + i,
        }),
      )
      const before = makeDataset({
        accounts,
        installmentPlans: [plan, other],
        transactions: rows,
      })
      const after = write(before, rows[0]!)
      const left = after.installmentPlans.map((p) => p.id)
      expect(left.includes(plan.id)).toBe(stays)
      expect(left).toContain(other.id)
      expect(after.installmentPlans.find((p) => p.id === plan.id)?.createdThrough).toBe(through)
      expect(after.installmentPlans.find((p) => p.id === other.id)).toEqual(other)
      const behind = after.transactions.filter((row) => row.id > 100)
      expect(behind.map((row) => row.planId === plan.id)).toEqual(rows.slice(1).map(() => stays))
      expect(cascadeOf(before, after)).toBe(cascade)
    },
  )

  it('reads as a plan written, for which a list waits, when one goes as another comes', () => {
    const [old, made] = [
      { ...planOn(accounts[1], 1, 3), id: 7 },
      { ...planOn(accounts[1], 1, 9), id: 8 },
    ]
    const before = makeDataset({ accounts, installmentPlans: [old] })
    expect(cascadeOf(before, { ...before, installmentPlans: [made] })).toBe('plan')
  })
})
