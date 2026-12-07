// @vitest-environment node
/**
 * The test site's demo ledger, put in place by the reset command's own code, read back the way the app reads it: every
 * route the screens call answers, the browser's loader holds 13 months as rows and the older ones as sums, and the
 * ledger has something for each screen to show. A change that leaves the demo ledger showing nothing fails here.
 */
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { apiDataSource } from '#src/data/apiDataSource.ts'
import { loadLedger } from '#src/data/ledgerLoader.ts'
import { groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { HYDRATED_DATA_MONTHS, ledgerMonths } from '#src/domain/ledger/index.ts'
import type { ExpenseDataset } from '#src/domain/types.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import {
  OWNER,
  createExpenseWorld,
  pinClock,
  type Handler,
  type World,
} from '#functions/_shared/testing/expenseWorld.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { onRequestGet as getRecommendations } from '#functions/api/recommendations/index.ts'
import { DEMO_MONTHS, buildDemoLedger, shiftMonth } from '#scripts/demo/ledger.ts'
import { runReset } from '#scripts/demo/reset.ts'
import { rowCounts } from '#scripts/demo/sql.ts'
import { TODAY, fakeWrangler, resetOptions } from '#scripts/demo/testKit.ts'
import { onRequestGet as getCube } from './cube'
import { onRequestGet as getReference } from './reference'
import { onRequestGet as getSeries } from './series'
import { onRequestGet as getList } from './transactions/list'
import { onRequestGet as getMonths } from './transactions/months'
import { onRequestGet as getRecent } from './transactions/recent'
import { onRequestGet as getSummary } from './transactions/summary'
import { onRequestGet as getUsage } from './usage'

const CURRENT = TODAY.slice(0, 7)
let sqlite: DatabaseSync
let world: World
let dataset: ExpenseDataset

beforeAll(async () => {
  pinClock(TODAY)
  sqlite = migratedDatabase()
  // The world lets its owner sign in; the reset then keeps that, as it keeps the allow-list on staging.
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  sqlite.exec('PRAGMA foreign_keys = ON')
  runReset(fakeWrangler(sqlite), resetOptions({ owner: OWNER }))
  dataset = await world.dataset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const expectedRows = () => rowCounts(buildDemoLedger({ owner: OWNER, today: TODAY })).transactions

async function call(
  handler: Handler,
  path: string,
): Promise<string> {
  const response = await world.call(handler, { path })
  expect(response.status, path).toBe(200)
  return response.text()
}

describe('the demo ledger, read as the app reads it', () => {
  it('answers every read the screens make', async () => {
    await call(getReference, '/reference')
    await call(getMonths, `/transactions/months?from=${shiftMonth(CURRENT, -2)}&to=${CURRENT}`)
    await call(getCube, `/cube?from=${shiftMonth(CURRENT, -(DEMO_MONTHS - 1))}&to=${CURRENT}`)
    await call(getList, '/transactions/list')
    await call(getSummary, '/transactions/summary')
    await call(getRecent, '/transactions/recent')
    await call(getSeries, '/series')
    await call(getUsage, '/usage')
    const review = await invokeExpenseApiRoute({
      handler: getRecommendations,
      repo: createD1ExpenseRepository(world.env),
      env: world.env,
      url: 'https://expenses.test/api/recommendations',
      method: 'GET',
      email: OWNER,
    })
    expect(review.status).toBe(200)
    const body = await review.text()
    expect(body).toContain('demo-review-1')
    expect(body).toContain('demo-review-2')
  })

  it('opens as a window of 13 months, with the older months as sums', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input, 'https://expenses.test')
      const handler = new Map<string, Handler>([
        ['/api/expenses/transactions/months', getMonths],
        ['/api/expenses/reference', getReference],
        ['/api/expenses/cube', getCube],
      ]).get(url.pathname)
      if (!handler) return new Response('not found', { status: 404 })
      return world.call(handler, { path: `${url.pathname.slice('/api/expenses'.length)}${url.search}` })
    })
    const { ledger, rowCount } = await loadLedger(apiDataSource as Required<typeof apiDataSource>)
    expect(ledger.hydratedMonths).toHaveLength(HYDRATED_DATA_MONTHS)
    expect(ledger.hydratedMonths.at(-1)).toBe(CURRENT)
    expect(ledger.cells.length).toBeGreaterThan(0)
    expect(ledger.cells.every((c) => c.budgetMonth < (ledger.hydratedMonths[0] ?? ''))).toBe(true)
    expect(ledgerMonths(ledger)).toHaveLength(DEMO_MONTHS)
    expect(rowCount).toBe(expectedRows())
  })

  it('gains no instalment when read, so the first visit after a reset shows the seed as it is', async () => {
    await world.dataset()
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: expectedRows() })
    expect(dataset.transactions).toHaveLength(expectedRows())
  })

  it('has one month much larger than the rest', () => {
    const perMonth = new Map<string, number>()
    for (const t of dataset.transactions) perMonth.set(t.budgetMonth, (perMonth.get(t.budgetMonth) ?? 0) + 1)
    const sizes = [...perMonth.values()].sort((a, b) => a - b)
    expect(perMonth.size).toBeGreaterThanOrEqual(16)
    expect(sizes.at(-1)).toBeGreaterThan(10 * (sizes[Math.floor(sizes.length / 2)] ?? 0))
  })

  it('has card statements paid and unpaid, so rows are posted and forecast', () => {
    expect(dataset.accounts.filter((a) => a.settlement === 'deferred').length).toBeGreaterThanOrEqual(2)
    expect(dataset.accountStatements.some((s) => s.paid)).toBe(true)
    expect(dataset.accountStatements.some((s) => !s.paid)).toBe(true)
    expect(new Set(dataset.transactions.map((t) => t.status))).toEqual(new Set(['posted', 'forecast', 'cancelled']))
  })

  it('has recurring charges the detection finds', () => {
    const found = groupTransactions(dataset.transactions).map((g) => g.key.normalizedDesc)
    for (const name of [
      'rent',
      'gym membership',
      'streaming',
      'metro pass',
      'phone plan',
      'electric bill',
      'payroll',
    ]) {
      expect(found, name).toContain(name)
    }
  })

  it('has plans running, finished and due, every kind of row, a settled claim and an open one', () => {
    const txns = dataset.transactions
    expect(dataset.installmentPlans.map((p) => p.active).sort()).toEqual([false, true, true])
    expect(new Set(txns.map((t) => t.type))).toEqual(new Set(['expense', 'income', 'investment', 'refund']))
    const payout = txns.find((t) => t.reportCount)
    expect(txns.filter((t) => t.settledBy === payout?.id)).toHaveLength(payout?.reportCount ?? -1)
    expect(txns.some((t) => t.flagId && !t.settledBy)).toBe(true)
    expect(dataset.flags.map((f) => f.reimbursable)).toEqual([true, false])
    expect(txns.filter((t) => (t.labelIds ?? []).length > 0).length).toBeGreaterThan(0)
  })

  it('has budgets, a plan to measure against, check-ins and an investment category', () => {
    expect(dataset.categories.filter((c) => c.monthlyBudgetCents > 0).length).toBeGreaterThan(5)
    const [active, ...others] = dataset.goalScenarios.filter((s) => s.isActive)
    expect(others).toEqual([])
    expect(dataset.goalScenarios.length).toBeGreaterThanOrEqual(3)
    expect(active?.planStartDate).toBe(dataset.wealthCheckins.map((c) => c.checkinDate).sort()[0])
    expect(dataset.wealthCheckins.length).toBeGreaterThan(3)
    for (const plan of dataset.goalScenarios) {
      expect(plan.startInvestedCents, plan.name).toBeLessThan(5_000_000)
      expect(plan.contributionSchedule.length, plan.name).toBeGreaterThan(0)
      expect(plan.housePriceCents, plan.name).toBeLessThan(40_000_000)
    }
    expect(dataset.goalScenarios.some((p) => p.lifeEvents.length > 0)).toBe(true)
    expect(dataset.goalScenarios.some((p) => p.housePurchaseYear !== null)).toBe(true)
    expect(new Set(dataset.goalScenarios.map((p) => p.retirementYears)).size).toBeGreaterThan(1)
    expect(new Set(dataset.goalScenarios.map((p) => p.homeCarryRate)).size).toBeGreaterThan(1)
    // Some milestones reached by the newest check-in and some still ahead, so Progress has both to show.
    const newest = [...dataset.wealthCheckins].sort((a, b) => a.checkinDate.localeCompare(b.checkinDate)).at(-1)
    const invested = newest?.entries.find((e) => e.accountId === 1)?.valueCents ?? 0
    const amounts = dataset.settings.milestones.map((m) => m.amountCents)
    expect(amounts.some((a) => a <= invested)).toBe(true)
    expect(amounts.some((a) => a > invested)).toBe(true)
    const investments = dataset.categories.find((c) => c.name === 'Investments')
    expect(dataset.settings.investmentCategoryId).toBe(investments?.id)
  })
})
