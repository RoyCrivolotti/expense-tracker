// @vitest-environment node
/**
 * What a new plan for a saved payment is refused for, over the real middleware, route and SQL: each refusal leaves the
 * ledger as it was, is the same when the request is sent again, and lets a corrected request through under its key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BULK_REVISION_MESSAGE } from '#src/domain/data/bulkEdit.ts'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthFullMessage } from '#src/domain/data/monthBound.ts'
import type { PlanForPayment } from '#src/domain/data/planForPayment.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld } from '#functions/_shared/testing/planWorld.ts'

const PRESS = 'one-press-of-save'
let sqlite: ReturnType<typeof migratedDatabase>
let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  sqlite = migratedDatabase()
  w = createPlanWorld(sqlite, sqliteD1(sqlite, newStats()))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type Body = Record<keyof PlanForPayment, unknown>
/** `body` with these fields of its payment, or of its plan. */
const payment = (fields: () => object) => (body: PlanForPayment) => ({
  ...body,
  payment: { ...body.payment, ...fields() },
})
const plan = (fields: () => object) => (body: PlanForPayment) => ({ ...body, plan: { ...body.plan, ...fields() } })
const asked = (fields: Partial<Body>) => (body: PlanForPayment) => ({ ...body, ...fields })

describe('a request that is not right', () => {
  it.each<[string, (body: PlanForPayment) => unknown]>([
    ['another person’s account on the payment', payment(() => ({ accountId: w.theirs.card }))],
    ['another person’s category on the payment', payment(() => ({ categoryId: w.theirs.category }))],
    ['another person’s flag on the payment', payment(() => ({ flagId: w.theirs.flag }))],
    ['another person’s account on the plan', plan(() => ({ accountId: w.theirs.card }))],
    ['another person’s category on the plan', plan(() => ({ categoryId: w.theirs.category }))],
    ['a withdrawal that is no investment', payment(() => ({ amountCents: -5 }))],
    ['a withdrawal in the amount alone', asked({ payment: { amountCents: -5 } })],
    ['a plan the payment already names', payment(() => ({ planId: 1 }))],
    ['a number the payment already names', payment(() => ({ installmentIndex: 2 }))],
    ['a reimbursement', payment(() => ({ settledBy: 1 }))],
    ['a field no payment has', payment(() => ({ owner: OTHER }))],
    ['no payment', asked({ payment: undefined })],
    ['no instalments', plan(() => ({ totalCount: 0 }))],
    ['more instalments than there can be', plan(() => ({ totalCount: 121 }))],
    ['less than a cent each', plan(() => ({ amountCents: 0 }))],
    ['a number past the last one', plan(() => ({ startInstallmentIndex: 4 }))],
    ['a number before the first one', plan(() => ({ startInstallmentIndex: 0 }))],
    ['a day no month has', plan(() => ({ dueDayOfMonth: 32 }))],
    ['a month that is none', plan(() => ({ anchorBudgetMonth: 'May' }))],
    ['a plan with no name', plan(() => ({ description: ' ' }))],
    ['no plan', asked({ plan: undefined })],
    ['no word on the plan the page shows', asked({ seenPlanId: undefined })],
    ['a plan shown that is no number', asked({ seenPlanId: 'none' })],
    ['nothing at all', () => null],
  ])('with %s is a 400 each time, and goes through once it is put right', async (_what, change) => {
    const { id } = await w.save()
    const before = w.held()
    const wrong = change(w.planned(w.sofa()))
    expect((await w.send(id, wrong, PRESS)).status).toBe(400)
    expect((await w.send(id, wrong, PRESS)).status).toBe(400)
    expect(w.held()).toEqual(before)
    expect((await w.send(id, w.planned(w.sofa()), PRESS)).status).toBe(201)
  })

  it.each<[string, (body: PlanForPayment) => unknown]>([
    ['a type there is none of', plan(() => ({ type: 'gift' }))],
    ['a number for a name', plan(() => ({ description: 5 }))],
  ])('with %s on the plan is a 500, as a plan alone is, and saves nothing', async (_what, change) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { id } = await w.save()
    const before = w.held()
    const wrong = change(w.planned(w.sofa())) as PlanForPayment
    expect((await w.send(id, wrong, PRESS)).status).toBe(500)
    expect((await w.makePlan(wrong, 'a-press-for-a-plan')).status).toBe(500)
    expect(w.held()).toEqual(before)
  })
})

describe('a payment that is not theirs to plan', () => {
  it.each<[string, (id: number) => number, string]>([
    ['another person’s', (id) => id, OTHER],
    ['one that is not there', (id) => id + 1, OWNER],
  ])('is not found when it is %s, each time, and leaves no plan', async (_what, which, email) => {
    const { id } = await w.save()
    const before = w.held()
    const own = { [OWNER]: w.mine, [OTHER]: w.theirs }[email]!
    const row = w.sofa({ accountId: own.card, categoryId: own.category })
    for (let i = 0; i < 2; i += 1) {
      const response = await w.send(which(id), w.planned(row), PRESS, email)
      expect([response.status, await response.json()]).toEqual([404, { error: 'Transaction not found' }])
    }
    expect(w.held()).toEqual(before)
  })
})

describe('a payment that is not on the plan the page shows', () => {
  interface Seen {
    paid: number[]
    seen: (planId: number) => number | null
  }
  it.each<[string, Seen]>([
    ['no plan, and it is the only one of a plan', { paid: [1], seen: () => null }],
    ['no plan, and it is one of several of a plan', { paid: [1, 2, 3], seen: () => null }],
    ['another plan', { paid: [1], seen: (planId) => planId + 1 }],
  ])('is refused where that is %s, each time, with nothing changed', async (_what, { paid, seen }) => {
    const { planId, of } = await w.onPlan({}, paid)
    await w.ledger()
    const before = w.held()
    for (let i = 0; i < 2; i += 1) {
      const response = await w.send(of[1]!.id, w.planned(of[1]!.row, { seen: seen(planId) }), PRESS)
      expect([response.status, await response.json()]).toEqual([409, { error: BULK_REVISION_MESSAGE }])
    }
    expect(w.held()).toEqual(before)
  })

  it('is refused where that plan was deleted since', async () => {
    const { planId, of } = await w.onPlan({}, [1])
    await w.dropPlan(planId)
    const before = w.held()
    const response = await w.send(of[1]!.id, w.planned(of[1]!.row, { seen: planId }), PRESS)
    expect([response.status, await response.json()]).toEqual([409, { error: BULK_REVISION_MESSAGE }])
    expect(w.held()).toEqual(before)
  })

  it('is refused where that is another person’s plan, which stays', async () => {
    const theirs = w.sofa({ accountId: w.theirs.card, categoryId: w.theirs.category })
    await w.makePlan(w.planned(theirs), 'their-own-press-of-save', OTHER)
    const [plan] = w.plans()
    const { id } = await w.save()
    expect((await w.send(id, w.planned(w.sofa(), { seen: Number(plan!.id) }), PRESS)).status).toBe(409)
    expect(w.plans()).toEqual([plan])
  })
})

describe('a month with no room', () => {
  const FULL = '2026-04'
  const fill = () =>
    sqlite
      .prepare(
        `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?)
         INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
         SELECT ?, ? || '-10', ?, 'Filler', ?, ?, 'expense', 500 FROM r`,
      )
      .run(MAX_ROWS_PER_REQUEST, OWNER, FULL, FULL, w.mine.card, w.mine.category)
  const inApril = () => w.planned(w.sofa({ budgetMonth: FULL, date: `${FULL}-09` }))

  it('refuses a payment moved into it each time, and takes it under the same key once there is room', async () => {
    const { id } = await w.save()
    fill()
    for (let i = 0; i < 2; i += 1) {
      const response = await w.send(id, inApril(), PRESS)
      expect([response.status, await response.json()]).toEqual([409, { error: monthFullMessage(FULL) }])
    }
    expect(w.plans()).toEqual([])
    sqlite.prepare('DELETE FROM transactions WHERE id = (SELECT MAX(id) FROM transactions)').run()
    expect((await w.send(id, inApril(), PRESS)).status).toBe(201)
  })

  it('takes a payment that is in it already', async () => {
    const { id } = await w.save(w.sofa({ budgetMonth: FULL, date: `${FULL}-09` }))
    fill()
    expect((await w.send(id, inApril(), PRESS)).status).toBe(201)
  })
})
