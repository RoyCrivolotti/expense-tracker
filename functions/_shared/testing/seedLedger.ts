/**
 * One owner's ledger with a row in every table the dataset reads, plus a spare, unreferenced row of each
 * kind a route can delete. Written through the real routes, so the middleware bumps as it would. The one
 * installment plan is due next month, so reading the dataset in October 2026 backfills nothing.
 */
import { onRequestPost as postAccount } from '#functions/api/expenses/accounts/index.ts'
import { onRequestPost as postCategory } from '#functions/api/expenses/categories/index.ts'
import { onRequestPost as postFlag } from '#functions/api/expenses/flags/index.ts'
import { onRequestPost as postLabel } from '#functions/api/expenses/labels/index.ts'
import { onRequestPost as postTransaction } from '#functions/api/expenses/transactions/index.ts'
import { onRequestPut as putTransactionLabels } from '#functions/api/expenses/transactions/[id]/labels.ts'
import { onRequestPost as postPlan } from '#functions/api/expenses/installment-plans/index.ts'
import { onRequestPost as postScenario } from '#functions/api/expenses/scenarios/index.ts'
import { onRequestPost as postWealthAccount } from '#functions/api/expenses/wealth-accounts/index.ts'
import { onRequestPost as postCheckin } from '#functions/api/expenses/wealth-checkins/index.ts'
import { onRequestPost as postAttachment } from '#functions/api/expenses/attachments/index.ts'
import { onRequestPut as putCashActual } from '#functions/api/expenses/cash-actuals/index.ts'
import { onRequestPut as putStatement } from '#functions/api/expenses/statements/index.ts'
import type { Handler, World } from './expenseWorld'
import { expense, scenarioInput, uploadForm } from './seedBodies'

export interface SeededIds {
  debit: number
  card: number
  groceries: number
  travel: number
  flag: number
  label: number
  spareAccount: number
  spareCategory: number
  spareFlag: number
  spareLabel: number
  spareTransaction: number
  transactions: number[]
  plan: number
  scenario: number
  spareScenario: number
  wealthAccount: number
  spareWealthAccount: number
  checkin: number
  spareCheckin: number
  attachment: number
}

async function created(
  world: World,
  handler: Handler,
  path: string,
  body: unknown,
): Promise<number> {
  const response = await world.call(handler, { method: 'POST', path, body })
  if (response.status !== 201) {
    throw new Error(`seeding ${path}: ${response.status} ${await response.text()}`)
  }
  return (await response.json<{ id: number }>()).id
}

async function ok(
  world: World,
  handler: Handler,
  method: string,
  path: string,
  body: unknown,
  params?: Record<string, string>,
) {
  const response = await world.call(handler, { method, path, body, ...(params ? { params } : {}) })
  if (response.status !== 200) throw new Error(`seeding ${method} ${path}: ${response.status}`)
  return response
}

type Reference = Pick<
  SeededIds,
  | 'debit'
  | 'card'
  | 'spareAccount'
  | 'groceries'
  | 'travel'
  | 'spareCategory'
  | 'flag'
  | 'spareFlag'
  | 'label'
  | 'spareLabel'
>

async function seedReference(world: World): Promise<Reference> {
  const account = (
    name: string,
    kind: string,
    settlement: string,
  ) => created(world, postAccount, '/accounts', { name, kind, settlement, active: true })
  const category = (
    name: string,
    sortOrder: number,
  ) => created(world, postCategory, '/categories', { name, monthlyBudgetCents: 50_000, sortOrder, active: true })
  const tag = (
    handler: Handler,
    path: string,
    name: string,
    color: string,
    sortOrder: number,
  ) => created(world, handler, path, { name, color, sortOrder, active: true })
  return {
    debit: await account('Debit', 'debit', 'immediate'),
    card: await account('Card', 'credit', 'deferred'),
    spareAccount: await account('Spare account', 'debit', 'immediate'),
    groceries: await category('Groceries', 1),
    travel: await category('Travel', 2),
    spareCategory: await category('Spare category', 3),
    flag: await tag(postFlag, '/flags', 'Work', '#6366F1', 0),
    spareFlag: await tag(postFlag, '/flags', 'Spare flag', '#10B981', 1),
    label: await tag(postLabel, '/labels', 'Trip', '#10B981', 0),
    spareLabel: await tag(postLabel, '/labels', 'Spare label', '#F59E0B', 1),
  }
}

type Ledger = Pick<SeededIds, 'transactions' | 'spareTransaction' | 'plan' | 'attachment'>

async function seedLedgerRows(
  world: World,
  r: Reference,
): Promise<Ledger> {
  const txn = (
    accountId: number,
    categoryId: number,
    description: string,
    day: string,
  ) => created(world, postTransaction, '/transactions', expense(accountId, categoryId, description, day))
  const t1 = await txn(r.debit, r.groceries, 'Market', '2026-10-02')
  const t2 = await txn(r.card, r.travel, 'Train', '2026-10-05')
  const spareTransaction = await txn(r.debit, r.groceries, 'Spare', '2026-10-06')
  await ok(
    world,
    putTransactionLabels,
    'PUT',
    `/transactions/${t2}/labels`,
    { labelIds: [r.label] },
    { id: String(t2) },
  )
  const plan = await created(world, postPlan, '/installment-plans', {
    description: 'Sofa',
    totalCount: 3,
    amountCents: 30_000,
    accountId: r.card,
    categoryId: r.travel,
    type: 'expense',
    anchorBudgetMonth: '2026-11',
    startInstallmentIndex: 1,
    active: true,
  })
  await ok(world, putStatement, 'PUT', '/statements', {
    accountId: r.card,
    yearMonth: '2026-09',
    paid: true,
    paidOn: '2026-09-20',
  })
  await ok(world, putCashActual, 'PUT', '/cash-actuals', { yearMonth: '2026-09', actualCashCents: 150_000 })
  const uploaded = await world.call(postAttachment, { method: 'POST', path: '/attachments', rawBody: uploadForm(t1) })
  if (uploaded.status !== 201) throw new Error(`seeding attachment: ${uploaded.status}`)
  const attachment = (await uploaded.json<{ id: number }>()).id
  return { transactions: [t1, t2], spareTransaction, plan, attachment }
}

type Planning = Pick<
  SeededIds,
  'scenario' | 'spareScenario' | 'wealthAccount' | 'spareWealthAccount' | 'checkin' | 'spareCheckin'
>

async function seedPlanning(world: World): Promise<Planning> {
  const wealthAccount = await created(world, postWealthAccount, '/wealth-accounts', {
    name: 'Broker',
    kind: 'investment',
    sortOrder: 0,
    archived: false,
  })
  const entries = [{ accountId: wealthAccount, valueCents: 5_000_000 }]
  return {
    scenario: await created(world, postScenario, '/scenarios', scenarioInput({ name: 'Base' })),
    spareScenario: await created(world, postScenario, '/scenarios', scenarioInput({ name: 'Spare' })),
    wealthAccount,
    spareWealthAccount: await created(world, postWealthAccount, '/wealth-accounts', {
      name: 'Spare wealth account',
      kind: 'cash',
      sortOrder: 1,
      archived: false,
    }),
    checkin: await created(world, postCheckin, '/wealth-checkins', { checkinDate: '2026-06-01', note: 'Q2', entries }),
    spareCheckin: await created(world, postCheckin, '/wealth-checkins', { checkinDate: '2026-07-01', entries }),
  }
}

export async function seedLedger(world: World): Promise<SeededIds> {
  const reference = await seedReference(world)
  const ledger = await seedLedgerRows(world, reference)
  const planning = await seedPlanning(world)
  return { ...reference, ...ledger, ...planning }
}
