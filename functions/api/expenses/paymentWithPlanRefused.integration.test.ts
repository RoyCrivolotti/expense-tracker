// @vitest-environment node
/**
 * What a new payment with its plan is refused for, over the real middleware, route and SQL: each refusal saves neither,
 * is the same when the request is sent again, and lets a corrected request through under its key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthFullMessage } from '#src/domain/data/monthBound.ts'
import type { PaymentWithPlan } from '#src/domain/data/planForPayment.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OWNER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, inMonth, type PlanWorld } from '#functions/_shared/testing/planWorld.ts'
import { beforeStatement } from '#functions/_shared/testing/savingBatches.ts'

const PRESS = 'one-press-of-add'
let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  sqlite = migratedDatabase()
  d1 = sqliteD1(sqlite, newStats())
  w = createPlanWorld(sqlite, d1)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** `body` with these fields of its payment, or of its plan. */
const payment = (fields: () => object) => (body: PaymentWithPlan) => ({
  ...body,
  payment: { ...body.payment, ...fields() },
})
const plan = (fields: () => object) => (body: PaymentWithPlan) => ({ ...body, plan: { ...body.plan, ...fields() } })

describe('a request that is not right', () => {
  it.each<[string, (body: PaymentWithPlan) => unknown, string]>([
    ['another person’s account on the payment', payment(() => ({ accountId: w.theirs.card })), 'Invalid accountId'],
    [
      'another person’s category on the payment',
      payment(() => ({ categoryId: w.theirs.category })),
      'Invalid categoryId',
    ],
    ['another person’s flag on the payment', payment(() => ({ flagId: w.theirs.flag })), 'Invalid flagId'],
    ['a flag that was deleted elsewhere', payment(() => ({ flagId: 999_999 })), 'Invalid flagId'],
    ['another person’s account on the plan', plan(() => ({ accountId: w.theirs.card })), 'Invalid accountId'],
    ['another person’s category on the plan', plan(() => ({ categoryId: w.theirs.category })), 'Invalid categoryId'],
    ['a withdrawal that is no investment', payment(() => ({ amountCents: -5 })), 'investment'],
    ['part of a cent', payment(() => ({ amountCents: 0.5 })), 'amountCents'],
    ['a date that is none', payment(() => ({ date: '2026-02-31' })), 'date'],
    ['no account', payment(() => ({ accountId: undefined })), 'are required'],
    ['a plan the payment already names', payment(() => ({ planId: 1 })), 'cannot name one'],
    ['a number the payment already names', payment(() => ({ installmentIndex: 2 })), 'cannot name one'],
    ['no payment', (body) => ({ ...body, payment: undefined }), 'payment is required'],
    ['a payment that is none', (body) => ({ ...body, payment: 'Sofa' }), 'payment is required'],
    ['no instalments', plan(() => ({ totalCount: 0 })), 'totalCount'],
    ['more instalments than there can be', plan(() => ({ totalCount: 121 })), 'totalCount'],
    ['less than a cent each', plan(() => ({ amountCents: 0 })), 'amountCents'],
    ['a number past the last one', plan(() => ({ startInstallmentIndex: 4 })), 'startInstallmentIndex'],
    ['a number before the first one', plan(() => ({ startInstallmentIndex: 0 })), 'startInstallmentIndex'],
    ['a day no month has', plan(() => ({ dueDayOfMonth: 32 })), 'dueDayOfMonth'],
    ['a month that is none', plan(() => ({ anchorBudgetMonth: 'May' })), 'anchorBudgetMonth'],
    ['a plan with no name', plan(() => ({ description: ' ' })), 'Description is required'],
    ['no plan', (body) => ({ ...body, plan: undefined }), 'plan is required'],
    ['a plan that is none', (body) => ({ ...body, plan: 3 }), 'plan is required'],
    ['nothing at all', () => null, 'Invalid JSON body'],
  ])('with %s is a 400 each time, and goes through once it is put right', async (_what, change, said) => {
    const before = w.held()
    const wrong = change(w.bought(w.sofa()))
    for (let i = 0; i < 2; i += 1) {
      const response = await w.add(wrong, PRESS)
      expect([response.status, await response.json()]).toEqual([
        400,
        { error: expect.stringContaining(said) as unknown },
      ])
      await w.ledger()
      expect(w.held()).toEqual(before)
    }
    expect((await w.add(w.bought(w.sofa()), PRESS)).status).toBe(201)
    expect(await w.ledger()).toEqual([['2026-05', 3_334, 1]])
  })

  it.each<[string, (body: PaymentWithPlan) => unknown]>([
    ['a type there is none of, on the payment', payment(() => ({ type: 'gift' }))],
    ['a type there is none of, on the plan', plan(() => ({ type: 'gift' }))],
    ['a number for a name, on the plan', plan(() => ({ description: 5 }))],
  ])('with %s is a 500, as in a request of its own, and saves neither', async (_what, change) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const before = w.held()
    expect((await w.add(change(w.bought(w.sofa())), PRESS)).status).toBe(500)
    expect(w.held()).toEqual(before)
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
  const makeRoom = () => sqlite.prepare('DELETE FROM transactions WHERE id = (SELECT MAX(id) FROM transactions)').run()
  const inApril = () => w.bought(w.sofa(inMonth(FULL)))

  it.each<[string, () => Promise<Response>]>([
    ['with a key', () => w.add(inApril(), PRESS)],
    ['without one', () => w.addWithoutKey(inApril())],
  ])('refuses both each time, and takes both once there is room, %s', async (_what, send) => {
    fill()
    for (let i = 0; i < 2; i += 1) {
      const response = await send()
      expect([response.status, await response.json()]).toEqual([409, { error: monthFullMessage(FULL) }])
      expect(w.plans()).toEqual([])
    }
    makeRoom()
    expect((await send()).status).toBe(201)
    expect(w.plans()).toHaveLength(1)
  })

  it('does not say that it is full when a payment leaves it at that moment', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fill()
    beforeStatement(d1, /^SELECT COALESCE[\s\S]* AS ok$/, () => Promise.resolve(makeRoom()))
    expect((await w.add(inApril(), PRESS)).status).toBe(500)
    expect(w.plans()).toEqual([])
    expect((await w.add(inApril(), PRESS)).status).toBe(201)
  })
})
