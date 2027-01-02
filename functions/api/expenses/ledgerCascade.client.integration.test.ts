// @vitest-environment node
/**
 * Writes the server cascades, end to end: the browser's own writes through the real routes, auth middleware and
 * D1 adapter's SQL on SQLite with the real migrations, the session patched the way a screen patches it, and the
 * list read in pages refreshed by `applyWrite`, which does so only when `patch()` says so. After every write the list on screen must equal a list
 * read afresh, with the steps in the order a seeded shuffle gives, so that no order of them is left to chance.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { apiDataSource } from '#src/data/apiDataSource.ts'
import { apiLedgerParts } from '#src/data/apiLedgerParts.ts'
import { applyWrite } from '#src/data/applyWrite.ts'
import { LedgerSession } from '#src/data/ledgerSession.ts'
import { TransactionPager } from '#src/data/transactionPager.ts'
import { sortedMonths } from '#src/domain/engine/dates.ts'
import type { TxnFilter } from '#src/domain/engine/transactions.ts'
import { mulberry32 } from '#src/domain/engine/rng.ts'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy } from '#src/domain/ledger/index.ts'
import type { ExpenseDataset } from '#src/domain/types.ts'
import { comparable } from '#src/testing/ledgerSource.ts'
import { seedDataset } from '#src/testing/seedSqlite.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { CAT, VISA } from '#src/testing/syntheticReference.ts'
import { patchAfterCategoryDelete, patchAfterFlag, patchAfterLabelDelete } from '#src/ui/referencePatches.ts'
import {
  patchAfterInstallmentPlanCreate,
  patchAfterInstallmentPlanDelete,
  patchAfterCreateWithPlan,
  patchAfterPlanForPayment,
} from '#src/ui/planningPatches.ts'
import {
  patchAfterBulkDelete,
  patchAfterStatementPaid,
  patchAfterTransactionDelete,
  patchAfterTransactionUpdate,
} from '#src/ui/datasetPatches.ts'
import {
  OWNER,
  createExpenseWorld,
  pinClock,
  type Handler,
  type World,
} from '#functions/_shared/testing/expenseWorld.ts'
import { onRequestGet as getCube } from './cube'
import { onRequestPatch as patchFlag } from './flags/[id]'
import { onRequestPost as postPlan } from './installment-plans/index'
import { onRequestDelete as deletePlan } from './installment-plans/[id]'
import { onRequestDelete as deleteCategory } from './categories/[id]'
import { onRequestDelete as deleteLabel } from './labels/[id]'
import { onRequestGet as getReference } from './reference'
import { onRequestPut as putStatement } from './statements/index'
import { onRequestDelete as deleteMany } from './transactions/bulk'
import { onRequestGet as getList } from './transactions/list'
import { onRequestGet as getMonths } from './transactions/months'
import { onRequestGet as getSummary } from './transactions/summary'
import { onRequestDelete as deleteOne, onRequestPatch as patchOne } from './transactions/[id]'
import { onRequestPost as postPlanOfPayment } from './transactions/[id]/plan'
import { onRequestPost as postWithPlan } from './transactions/with-plan'

const SLOW = 120_000
const WINDOWED: HydrationPolicy = { dataMonths: HYDRATED_DATA_MONTHS }

/** Routes the browser's requests to the handlers, the way Pages does, with the id of a `[id]` route as its param. */
function routeFetch(world: World) {
  const routes: Array<[RegExp, string, Handler]> = [
    [/^\/api\/expenses\/transactions\/months$/, 'GET', getMonths],
    [/^\/api\/expenses\/transactions\/list$/, 'GET', getList],
    [/^\/api\/expenses\/transactions\/summary$/, 'GET', getSummary],
    [/^\/api\/expenses\/reference$/, 'GET', getReference],
    [/^\/api\/expenses\/cube$/, 'GET', getCube],
    [/^\/api\/expenses\/installment-plans$/, 'POST', postPlan],
    [/^\/api\/expenses\/installment-plans\/(\d+)$/, 'DELETE', deletePlan],
    [/^\/api\/expenses\/transactions\/(\d+)\/plan$/, 'POST', postPlanOfPayment],
    [/^\/api\/expenses\/transactions\/with-plan$/, 'POST', postWithPlan],
    [/^\/api\/expenses\/transactions\/bulk$/, 'DELETE', deleteMany],
    [/^\/api\/expenses\/transactions\/(\d+)$/, 'PATCH', patchOne],
    [/^\/api\/expenses\/transactions\/(\d+)$/, 'DELETE', deleteOne],
    [/^\/api\/expenses\/flags\/(\d+)$/, 'PATCH', patchFlag],
    [/^\/api\/expenses\/labels\/(\d+)$/, 'DELETE', deleteLabel],
    [/^\/api\/expenses\/categories\/(\d+)$/, 'DELETE', deleteCategory],
    [/^\/api\/expenses\/statements$/, 'PUT', putStatement],
  ]
  return async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(String(input), 'https://expenses.test')
    const method = init?.method ?? 'GET'
    for (const [pattern, verb, handler] of routes) {
      const match = pattern.exec(url.pathname)
      if (!match || verb !== method) continue
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      return world.call(handler, {
        method,
        path: `${url.pathname.slice('/api/expenses'.length)}${url.search}`,
        ...(match[1] ? { params: { id: match[1] } } : {}),
        ...(body ? { body } : {}),
      })
    }
    throw new Error(`no route for ${method} ${url.pathname}`)
  }
}

interface Step {
  name: string
  /** The list on screen when it happens: what it reaches, in a range short enough to be read in one page. */
  filter: (months: string[]) => TxnFilter
  /** Makes the write through the real routes, and answers the patch the screen applies for it. */
  write: (months: string[]) => Promise<(d: ExpenseDataset) => ExpenseDataset>
}

const recent = (months: string[]): TxnFilter => ({
  dateFrom: `${months[months.length - 3]!}-01`,
  dateTo: `${months[months.length - 1]!}-31`,
})

const STEPS: Step[] = [
  {
    name: 'a plan deleted',
    filter: recent,
    write: async () => {
      await apiDataSource.deleteInstallmentPlan(1)
      return (d) => patchAfterInstallmentPlanDelete(d, 1)
    },
  },
  {
    name: 'a plan added',
    filter: recent,
    write: async (months) => {
      const plan = await apiDataSource.createInstallmentPlan({
        description: 'Sofa',
        totalCount: 12,
        amountCents: 9_900,
        accountId: VISA,
        categoryId: CAT.groceries,
        type: 'expense',
        anchorBudgetMonth: months[months.length - 3]!,
        startInstallmentIndex: 1,
        active: true,
      })
      return (d) => patchAfterInstallmentPlanCreate(d, plan)
    },
  },
  {
    name: 'a payment added with its plan, whose later ones are due',
    filter: recent,
    write: async (months) => {
      const month = months[months.length - 3]!
      const what = { description: 'Sofa', accountId: VISA, categoryId: CAT.groceries, type: 'expense' as const }
      const made = await apiDataSource.createTransactionWithPlan({
        payment: { ...what, date: `${month}-04`, budgetMonth: month, amountCents: 3_334, cancelled: false },
        plan: {
          ...what,
          totalCount: 3,
          amountCents: 3_333,
          anchorBudgetMonth: month,
          startInstallmentIndex: 1,
          active: true,
        },
      })
      return (d) => patchAfterCreateWithPlan(d, made)
    },
  },
  {
    name: 'a plan given to a payment that was saved',
    filter: recent,
    write: async (months) => {
      const month = months[months.length - 3]!
      const row = source.transactions.find((t) => t.budgetMonth === month && t.accountId === VISA && !t.planId)!
      const made = await apiDataSource.addPlanToTransaction(row.id, {
        payment: { amountCents: 3_334 },
        plan: {
          description: row.description,
          totalCount: 3,
          amountCents: 3_333,
          accountId: VISA,
          categoryId: CAT.groceries,
          type: 'expense',
          anchorBudgetMonth: month,
          startInstallmentIndex: 1,
          active: true,
        },
        seenPlanId: null,
      })
      return (d) => patchAfterPlanForPayment(d, made)
    },
  },
  {
    name: 'a payment moved to a new plan, which empties the one it was on',
    filter: recent,
    write: async (months) => {
      const month = months[months.length - 2]!
      const row = source.transactions.find((t) => t.budgetMonth === month && t.accountId === VISA && !t.planId)!
      const plan = {
        description: row.description,
        totalCount: 4,
        amountCents: 2_500,
        accountId: VISA,
        categoryId: CAT.groceries,
        type: 'expense' as const,
        anchorBudgetMonth: month,
        startInstallmentIndex: 4,
        active: true,
      }
      const first = await apiDataSource.addPlanToTransaction(row.id, { payment: {}, plan, seenPlanId: null })
      const made = await apiDataSource.addPlanToTransaction(row.id, {
        payment: { amountCents: 2_000 },
        plan: { ...plan, totalCount: 5, amountCents: 2_000, startInstallmentIndex: 1 },
        seenPlanId: first.plan.id,
      })
      return (d) => patchAfterPlanForPayment(d, made)
    },
  },
  {
    name: 'a flag given an auto-label',
    filter: recent,
    write: async () => {
      const flag = await apiDataSource.updateFlag(1, { autoLabelId: 1 })
      return (d) => patchAfterFlag(d, flag)
    },
  },
  {
    name: 'a label deleted',
    filter: recent,
    write: async () => {
      await apiDataSource.deleteLabel(2)
      return (d) => patchAfterLabelDelete(d, 2)
    },
  },
  {
    name: 'a category deleted, its rows moved',
    filter: recent,
    write: async () => {
      const result = await apiDataSource.deleteCategory(CAT.shopping, { reassignToId: CAT.groceries })
      return (d) => patchAfterCategoryDelete(d, CAT.shopping, result)
    },
  },
  {
    name: 'an old card statement marked unpaid',
    filter: (months) => ({ dateFrom: `${months[2]!}-01`, dateTo: `${months[2]!}-28` }),
    write: async (months) => {
      const statement = await apiDataSource.setStatementPaid(VISA, months[2]!, false)
      return (d) => patchAfterStatementPaid(d, statement)
    },
  },
]

let world: World
let source: ExpenseDataset
let months: string[]

beforeAll(() => {
  source = syntheticLedger({ months: 24, perMonth: 10, seed: 1, endMonth: '2026-08' })
  months = sortedMonths(source.transactions.map((t) => t.budgetMonth))
})
afterAll(() => vi.useRealTimers())
afterEach(() => vi.unstubAllGlobals())

function shuffled<T>(
  items: T[],
  seed: number,
): T[] {
  const rnd = mulberry32(seed)
  const order = [...items]
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

/** The list once everything it shows has been read, as a screen scrolled to the end has: a refresh keeps the depth it had. */
async function listOf(pager: TransactionPager) {
  const idle = () => {
    const state = pager.getState()
    expect(state.loading || state.refreshing).toBe(false)
  }
  await vi.waitFor(idle)
  while (!pager.getState().complete) {
    pager.loadMore()
    await vi.waitFor(idle)
  }
  return pager.getState()
}

/** The list a fresh screen would show, read now. */
async function freshList(filter: TxnFilter) {
  const pager = new TransactionPager(apiLedgerParts)
  pager.attach()
  pager.setFilter(filter)
  return listOf(pager)
}

/** A page opened on the seeded ledger, after `first` has added to it: what it holds, and its list. */
async function openPage(first = () => Promise.resolve()) {
  pinClock('2026-08-20')
  const sqlite = migratedDatabase()
  sqlite.exec('PRAGMA foreign_keys = OFF')
  seedDataset(sqlite, OWNER, source)
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  vi.stubGlobal('fetch', routeFetch(world))
  await first()
  const session = new LedgerSession(apiLedgerParts, { policy: WINDOWED })
  await session.open()
  const pager = new TransactionPager(apiLedgerParts)
  pager.attach()
  return { session, pager }
}

describe('a write the server cascades, in a window', () => {
  it.each([1, 2, 3, 4])(
    'refreshes the list only when patch() says so, and the list then equals a fresh read (order %i)',
    async (seed) => {
      const { session, pager } = await openPage()
      for (const step of shuffled(STEPS, seed)) {
        const filter = step.filter(months)
        pager.setFilter(filter)
        await listOf(pager)
        const patch = await step.write(months)
        applyWrite(session, pager, patch)
        // The session reads the ledger again after a cascade, at the same time as the list.
        await new Promise((resolve) => setTimeout(resolve, 60))
        const shown = await listOf(pager)
        const fresh = await freshList(filter)

        expect(comparable(shown.rows), `${step.name}, order ${seed}`).toEqual(comparable(fresh.rows))
        await vi.waitFor(() => expect(pager.getState().summaryStale).toBe(false))
        expect(pager.getState().summary?.count, `${step.name}, order ${seed}`).toBe(fresh.rows.length)
      }
    },
    SLOW,
  )
})

type Taken = (id: number) => Promise<(d: ExpenseDataset) => ExpenseDataset>
const TAKEN: [string, Taken, number][] = [
  [
    'taken off it',
    async (id) => {
      const row = await apiDataSource.updateTransaction(id, { planId: null })
      return (d) => patchAfterTransactionUpdate(d, row)
    },
    1,
  ],
  [
    'deleted',
    async (id) => {
      await apiDataSource.deleteTransaction(id)
      return (d) => patchAfterTransactionDelete(d, id)
    },
    0,
  ],
  [
    'deleted in a selection',
    async (id) => {
      await apiDataSource.deleteTransactions([id])
      return (d) => patchAfterBulkDelete(d, [id])
    },
    0,
  ],
]

it.each(TAKEN)(
  "a card plan's only payment %s: the page has no plan, and its list the payment no second time",
  async (_how, take, left) => {
    const month = months[months.length - 1]!
    const row = source.transactions.find((t) => t.budgetMonth === month && t.accountId === VISA && !t.planId)!
    let planId = 0
    const { session, pager } = await openPage(async () => {
      const plan = {
        description: row.description,
        totalCount: 8,
        amountCents: row.amountCents,
        accountId: VISA,
        categoryId: CAT.groceries,
        type: 'expense' as const,
        anchorBudgetMonth: month,
        startInstallmentIndex: 2,
        active: true,
      }
      planId = (await apiDataSource.addPlanToTransaction(row.id, { payment: {}, plan, seenPlanId: null })).plan.id
    })
    const plans = () => session.getState().held!.reference.installmentPlans.map((p) => p.id)
    expect(plans()).toContain(planId)
    pager.setFilter(recent(months))
    const before = await listOf(pager)
    const same = (rows: typeof before.rows) =>
      rows.filter(
        (t) => t.budgetMonth === month && t.description === row.description && t.amountCents === row.amountCents,
      )
    expect(same(before.rows).map((t) => t.id)).toEqual([row.id])

    applyWrite(session, pager, await take(row.id))
    expect(plans()).not.toContain(planId)
    await new Promise((resolve) => setTimeout(resolve, 60))
    const shown = await listOf(pager)
    expect(plans()).not.toContain(planId)
    expect(same(shown.rows)).toHaveLength(left)
    expect(comparable(shown.rows)).toEqual(comparable((await freshList(recent(months))).rows))
  },
  SLOW,
)
