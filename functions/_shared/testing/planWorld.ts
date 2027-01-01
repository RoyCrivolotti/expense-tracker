/**
 * Two people with a card paid monthly and a debit account each, and the requests that put a saved payment on a plan, over
 * the real middleware, routes and SQL. It takes the database, as `expenseWorld` does, so that this file needs no Node
 * types. "Now" is 20 May 2026 (`PLAN_DAY`), so a card's plan has the payments up to May filled in by the next read.
 */
import type { PlanForPayment } from '#src/domain/data/planForPayment.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import { shiftBudgetMonth } from '#src/domain/engine/dates.ts'
import { onRequestGet as getCube } from '#functions/api/expenses/cube.ts'
import { onRequestDelete as deletePlan } from '#functions/api/expenses/installment-plans/[id].ts'
import { onRequestPost as postPlan } from '#functions/api/expenses/installment-plans/index.ts'
import { onRequestDelete as deleteOne, onRequestPatch as patchOne } from '#functions/api/expenses/transactions/[id].ts'
import { onRequestDelete as deleteMany } from '#functions/api/expenses/transactions/bulk.ts'
import { onRequestPost as postPlanOfPayment } from '#functions/api/expenses/transactions/[id]/plan.ts'
import { onRequestPost as postOne } from '#functions/api/expenses/transactions/index.ts'
import { onRequestGet as getList } from '#functions/api/expenses/transactions/list.ts'
import { onRequestGet as getMonths } from '#functions/api/expenses/transactions/months.ts'
import { onRequestGet as getSummary } from '#functions/api/expenses/transactions/summary.ts'
import type { SqliteDb } from './correctionWorld'
import { OTHER, OWNER, createExpenseWorld, type Handler, type World } from './expenseWorld'

export const PLAN_DAY = '2026-05-20'

/** One payment as the screens show it: its month, its cents, and its number in its plan, null for none. */
export type Shown = [month: string, cents: number, number: number | null]

/** The form's new plan: how many, this payment's number, what it and each later one come to, and the plan shown. */
export interface Asked {
  count?: number
  at?: number
  now?: number
  each?: number
  seen?: number | null
}

/** A payment near the end of `month`. */
export const inMonth = (month: string) => ({ budgetMonth: month, date: `${month}-28` })

type Ids = Record<'card' | 'debit' | 'category' | 'flag' | 'label', number>
const YEAR = '?from=2026-01&to=2026-12'

function seed(
  sqlite: SqliteDb,
  owner: string,
): Ids {
  const add = (sql: string) => Number((sqlite.prepare(sql).run(owner) as { lastInsertRowid: number }).lastInsertRowid)
  const label = add("INSERT INTO labels (name, color, owner) VALUES ('Trip', '#000000', ?)")
  return {
    label,
    card: add("INSERT INTO accounts (name, kind, settlement, owner) VALUES ('Card', 'credit', 'deferred', ?)"),
    debit: add("INSERT INTO accounts (name, kind, settlement, owner) VALUES ('Bank', 'debit', 'immediate', ?)"),
    category: add("INSERT INTO categories (name, owner) VALUES ('Home', ?)"),
    flag: add(`INSERT INTO flags (name, color, auto_label_id, owner) VALUES ('Work', '#000000', ${label}, ?)`),
  }
}

/** A payment of the person, and what the form asks for when it is put on a new plan. */
function formOf(mine: Ids) {
  const sofa = (over: Partial<Transaction> = {}) => ({
    date: '2026-05-04',
    budgetMonth: '2026-05',
    description: 'Sofa',
    accountId: mine.card,
    categoryId: mine.category,
    type: 'expense' as Transaction['type'],
    amountCents: 10_000,
    cancelled: false,
    ...over,
  })
  const planned = (
    row: ReturnType<typeof sofa>,
    { count = 3, at = 1, now = 3_334, each = 3_333, seen = null }: Asked = {},
  ): PlanForPayment => ({
    payment: { ...row, amountCents: now },
    plan: {
      description: row.description,
      totalCount: count,
      amountCents: each,
      accountId: row.accountId,
      categoryId: row.categoryId,
      type: row.type,
      anchorBudgetMonth: row.budgetMonth,
      startInstallmentIndex: at,
      dueDayOfMonth: Number(row.date.slice(8)),
      active: true,
    },
    seenPlanId: seen,
  })
  return { sofa, planned }
}

function requestsOf(world: World) {
  const ask = (
    id: number,
    body: unknown,
    headers: Record<string, string>,
    email = OWNER,
  ) => world.call(postPlanOfPayment, { method: 'POST', params: { id: `${id}` }, body, email, headers })

  return {
    save: async (row: object) => (await world.call(postOne, { method: 'POST', body: row })).json<Transaction>(),
    send: (
      id: number,
      body: unknown,
      key: string,
      email?: string,
    ) => ask(id, body, { [REQUEST_KEY_HEADER]: key }, email),
    sendWithoutKey: (
      id: number,
      body: unknown,
    ) => ask(id, body, {}),
    /** The plan alone, as a page that is older than the one request sends it before its edit. */
    makePlan: (
      body: PlanForPayment,
      key: string,
      email = OWNER,
    ) => world.call(postPlan, { method: 'POST', body: body.plan, email, headers: { [REQUEST_KEY_HEADER]: key } }),
    edit: (
      id: number,
      body: object,
      email = OWNER,
    ) => world.call(patchOne, { method: 'PATCH', params: { id: `${id}` }, body, email }),
    drop: (
      id: number,
      email = OWNER,
    ) => world.call(deleteOne, { method: 'DELETE', params: { id: `${id}` }, email }),
    dropMany: (
      ids: number[],
      email = OWNER,
    ) => world.call(deleteMany, { method: 'DELETE', body: { ids }, email }),
    dropPlan: (id: number) => world.call(deletePlan, { method: 'DELETE', params: { id: `${id}` } }),
  }
}

/** What the screens and the database show. Times are the real clock's, so a reading leaves them out. */
function readingsOf(
  sqlite: SqliteDb,
  world: World,
) {
  const untimed = (text: string) => JSON.parse(text.replace(/"(createdAt|revision)":"[^"]*"/g, '"$1":""')) as object
  const get = async (
    handler: Handler,
    path: string,
  ) => {
    const response = await world.call(handler, { path })
    return [response.status, untimed(await response.text())]
  }
  const all = (table: string) =>
    sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all() as Record<string, unknown>[]

  return {
    /** What any device's next read shows, which is also what has the server fill in the payments that are due. */
    ledger: async (): Promise<Shown[]> => {
      const { transactions } = await world.dataset()
      return transactions
        .map((t): Shown => [t.budgetMonth, t.amountCents, t.installmentIndex ?? null])
        .sort((a, b) => a[0].localeCompare(b[0]) || b[1] - a[1])
    },
    /** Every reading the screens are drawn from, after one that fills in what is due. */
    readings: async () => ({
      dataset: untimed(JSON.stringify(await world.dataset())),
      list: await get(getList, '/transactions/list?limit=100'),
      months: await get(getMonths, `/transactions/months${YEAR}`),
      summary: await get(getSummary, '/transactions/summary'),
      cube: await get(getCube, `/cube${YEAR}`),
    }),
    rows: () => all('transactions'),
    plans: () => all('installment_plans'),
    /** All a request can change here. A refused or repeated one leaves it as it was. */
    held: () => ['transactions', 'installment_plans', 'transaction_labels', 'ledger_months'].map(all),
  }
}

export function createPlanWorld(
  sqlite: SqliteDb,
  d1: D1Database,
) {
  const world = createExpenseWorld(sqlite, d1)
  const [mine, theirs] = [seed(sqlite, OWNER), seed(sqlite, OTHER)]
  const form = formOf(mine)
  const requests = requestsOf(world)
  const save = (row: object = form.sofa()) => requests.save(row)
  let made = 0

  /**
   * A plan with the payments `numbers` on it, none of them by a read: five of 20,00 € from March unless `over` and
   * `count` say otherwise. Returns the plan's id and each payment's row and id by its number.
   */
  async function onPlan(
    over: Partial<Transaction>,
    numbers: number[],
    count = 5,
  ) {
    const at = numbers[0]!
    const first = form.sofa({ budgetMonth: '2026-03', amountCents: 2_000, ...over })
    const row = { ...first, date: `${first.budgetMonth}-04` }
    const asked = form.planned(row, { count, at, now: first.amountCents, each: Math.abs(first.amountCents) })
    made += 1
    const plan = await (await requests.makePlan(asked, `the-press-of-plan-${made}`)).json<InstallmentPlan>()
    const of: Record<number, { row: typeof row; id: number }> = {}
    for (const number of numbers) {
      const budgetMonth = shiftBudgetMonth(row.budgetMonth, number - at)
      const paid = { ...row, budgetMonth, date: `${budgetMonth}-04` }
      const { id } = await save({ ...paid, planId: plan.id, installmentIndex: number })
      of[number] = { row: paid, id }
    }
    return { planId: plan.id, of }
  }
  return { world, mine, theirs, onPlan, ...form, ...requests, save, ...readingsOf(sqlite, world) }
}

export type PlanWorld = ReturnType<typeof createPlanWorld>
