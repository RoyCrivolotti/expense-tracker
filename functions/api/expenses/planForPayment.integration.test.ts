// @vitest-environment node
/**
 * A new plan for a payment that is already saved, over the real middleware, route and SQL: what the ledger holds after
 * it. `planForPaymentRepeats` has the request sent again, late or stopped, and `planForPaymentRefused` what it refuses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannedPayment } from '#src/domain/data/planForPayment.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_CASES } from '#functions/_shared/testing/planCases.ts'
import { PLAN_COMBINATIONS } from '#functions/_shared/testing/planCombinations.ts'
import { PLAN_DAY, createPlanWorld, inMonth, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import { onRequestPatch as patchBulk } from './transactions/bulk'

const PRESS = 'one-press-of-save'
const open = () => {
  const sqlite = migratedDatabase()
  return createPlanWorld(sqlite, sqliteD1(sqlite, newStats()))
}
let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  w = open()
})
afterEach(() => void vi.useRealTimers())

describe('a new plan for a saved payment', () => {
  it.each(PLAN_CASES)('has one payment a month for %s', async (_what, { account, over, asked, ledger, active }) => {
    const row = w.sofa({ ...over, accountId: w.mine[account] })
    const { id } = await w.save(row)
    const response = await w.send(id, w.planned(row, asked), PRESS)
    expect(response.status).toBe(201)
    const { transaction, plan } = await response.json<PlannedPayment>()
    const link = { id, planId: plan.id, installmentIndex: asked.at, amountCents: asked.now }
    expect(transaction).toMatchObject(link)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toMatchObject([{ id: plan.id, active: Number(active), total_count: asked.count }])
  })
})

describe('ends as an older page’s plan and then edit do when nothing reads between them', () => {
  it.each(PLAN_COMBINATIONS)(
    '$shape over $count from $month on $account',
    async ({ over, share, account, month, count }) => {
      const [once, older] = [w, open()]
      const row = once.sofa({ ...over, ...inMonth(month), accountId: once.mine[account], flagId: once.mine.flag })
      const body = once.planned(row, { count, ...share(row.amountCents, count) })
      const { id } = await once.save(row)
      expect((await once.send(id, body, PRESS)).status).toBe(201)

      await older.save(row)
      const plan = await (await older.makePlan(body, PRESS)).json<{ id: number }>()
      expect((await older.edit(id, { ...body.payment, planId: plan.id, installmentIndex: 1 })).status).toBe(200)
      expect(await once.readings()).toEqual(await older.readings())
    },
  )
})

describe('the edit that comes with it', () => {
  it('is applied whole: account, month, flag and its label, and a name for the suggestions', async () => {
    const { id } = await w.save()
    const moved = {
      ...w.sofa({ accountId: w.mine.debit, description: 'Sófa  Azul', budgetMonth: '2026-04', date: '2026-04-30' }),
      flagId: w.mine.flag,
    }
    const { transaction, plan } = await (await w.send(id, w.planned(moved), PRESS)).json<PlannedPayment>()
    expect(transaction).toMatchObject({ ...moved, amountCents: 3_334, labelIds: [w.mine.label] })
    expect(plan).toMatchObject({ anchorBudgetMonth: '2026-04', dueDayOfMonth: 30, active: true })
    await w.save(moved)
    const [planned, plain] = w.rows()
    expect(planned!.description_norm).toBe(plain!.description_norm)
  })

  it('leaves a payment that was paid back tied to its reimbursement', async () => {
    const [hotel, refund] = [await w.save(), await w.save(w.sofa({ type: 'refund', description: 'Paid back' }))]
    const settle = { ids: [hotel.id], patch: { settledBy: refund.id } }
    expect((await w.world.call(patchBulk, { method: 'PATCH', body: settle })).status).toBe(200)
    await w.send(hotel.id, w.planned(w.sofa()), PRESS)
    await w.send(hotel.id, w.planned(w.sofa()), PRESS)
    const { transactions } = await w.world.dataset()
    expect(transactions).toHaveLength(2)
    expect(transactions.find((t) => t.id === hotel.id)).toMatchObject({ settledBy: refund.id, installmentIndex: 1 })
  })

  it('takes an amount alone below zero for an investment, which the payment is', async () => {
    const { id } = await w.save(w.sofa({ type: 'investment' }))
    const { plan } = w.planned(w.sofa({ type: 'investment' }), { each: 250 })
    const response = await w.send(id, { plan, payment: { amountCents: -250 }, seenPlanId: null }, PRESS)
    expect([response.status, w.rows()[0]!.amount_cents]).toEqual([201, -250])
  })

  it('is taken with fields the plan and the request do not have, which are left out, the owner among them', async () => {
    const { id } = await w.save()
    const body = w.planned(w.sofa())
    const extra = { owner: 'sam@example.com', id: 77, requestKey: 'another' }
    expect((await w.send(id, { ...body, ...extra, plan: { ...body.plan, ...extra } }, PRESS)).status).toBe(201)
    expect(w.plans()).toMatchObject([{ owner: w.rows()[0]!.owner, id: w.rows()[0]!.plan_id }])
    expect(w.plans()[0]!.id).not.toBe(77)
  })
})

describe('a payment that is on a plan', () => {
  it.each<[string, { account: 'card' | 'debit'; paid: number[]; ledger: Shown[]; plans: number }]>([
    [
      'the only one, on a card',
      {
        account: 'card',
        paid: [1],
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 500, 2],
          ['2026-05', 500, 3],
        ],
        plans: 1,
      },
    ],
    ['the only one, on a debit account', { account: 'debit', paid: [1], ledger: [['2026-03', 500, 1]], plans: 2 }],
    [
      'the first of three, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, 2],
          ['2026-04', 500, 2],
          ['2026-05', 2_000, 3],
          ['2026-05', 500, 3],
        ],
        plans: 2,
      },
    ],
    [
      'the first of three, on a debit account',
      {
        account: 'debit',
        paid: [1, 2, 3],
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, 3],
        ],
        plans: 2,
      },
    ],
  ])(
    'moves to the new one when it is %s, and a card plan it leaves empty goes',
    async (_what, { account, paid, ledger, plans }) => {
      const { planId, of } = await w.onPlan({ accountId: w.mine[account] }, paid)
      const { id, row } = of[1]!
      const body = w.planned(row, { count: 4, now: 500, each: 500, seen: planId })
      const answer = await (await w.send(id, body, PRESS)).json<PlannedPayment>()
      expect(answer.transaction).toMatchObject({ id, planId: answer.plan.id, installmentIndex: 1, amountCents: 500 })
      expect(await w.ledger()).toEqual(ledger)
      expect(w.plans()).toHaveLength(plans)
      expect(await (await w.send(id, body, PRESS)).json()).toEqual(answer)
      expect(await w.ledger()).toEqual(ledger)
    },
  )

  it.each<[string, { account: 'card' | 'debit'; number: number; ledger: Shown[] }]>([
    [
      'the middle of three, on a card',
      {
        account: 'card',
        number: 2,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 500, 1],
          ['2026-05', 2_000, 3],
          ['2026-05', 500, 2],
        ],
      },
    ],
    [
      'the middle of three, on a debit account',
      {
        account: 'debit',
        number: 2,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 500, 1],
          ['2026-05', 2_000, 3],
        ],
      },
    ],
    [
      // The first plan has no May payment any more, so its own is due again: it counts from the highest number it has.
      'the newest of three, on a card',
      {
        account: 'card',
        number: 3,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, 3],
          ['2026-05', 500, 1],
        ],
      },
    ],
    [
      'the newest of three, on a debit account',
      {
        account: 'debit',
        number: 3,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, 2],
          ['2026-05', 500, 1],
        ],
      },
    ],
  ])('moves to the new one when it is %s, and the first plan stays', async (_what, { account, number, ledger }) => {
    const { planId, of } = await w.onPlan({ accountId: w.mine[account] }, [1, 2, 3])
    const [first] = w.plans()
    const { id, row } = of[number]!
    await w.send(id, w.planned(row, { count: 4, now: 500, each: 500, seen: planId }), PRESS)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()[0]).toEqual(first)
  })

  // A read fills in a card plan as if its cancelled payments were not there, so a plan with only those left goes too.
  it.each<
    [
      string,
      { account: 'card' | 'debit'; paid: number[]; cancelled: number[]; moved: number; ledger: Shown[]; plans: number },
    ]
  >([
    [
      'the other is cancelled, on a card',
      {
        account: 'card',
        paid: [1, 2],
        cancelled: [2],
        moved: 1,
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, null],
          ['2026-04', 500, 2],
          ['2026-05', 500, 3],
        ],
        plans: 1,
      },
    ],
    [
      'the other is cancelled and came first, on a card',
      {
        account: 'card',
        paid: [1, 2],
        cancelled: [1],
        moved: 2,
        ledger: [
          ['2026-03', 2_000, null],
          ['2026-04', 500, 1],
          ['2026-05', 500, 2],
        ],
        plans: 1,
      },
    ],
    [
      'both others are cancelled, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        cancelled: [2, 3],
        moved: 1,
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, null],
          ['2026-04', 500, 2],
          ['2026-05', 2_000, null],
          ['2026-05', 500, 3],
        ],
        plans: 1,
      },
    ],
    [
      'one of two others is cancelled, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        cancelled: [2],
        moved: 1,
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, 2],
          ['2026-04', 500, 2],
          ['2026-05', 2_000, 3],
          ['2026-05', 500, 3],
        ],
        plans: 2,
      },
    ],
    [
      'it is the only one and was cancelled itself, on a card',
      {
        account: 'card',
        paid: [1],
        cancelled: [1],
        moved: 1,
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 500, 2],
          ['2026-05', 500, 3],
        ],
        plans: 1,
      },
    ],
    [
      'the other is cancelled, on a debit account',
      {
        account: 'debit',
        paid: [1, 2],
        cancelled: [2],
        moved: 1,
        ledger: [
          ['2026-03', 500, 1],
          ['2026-04', 2_000, 2],
        ],
        plans: 2,
      },
    ],
  ])('moves to the new one when %s', async (_what, { account, paid, cancelled, moved, ledger, plans }) => {
    const { planId, of } = await w.onPlan({ accountId: w.mine[account] }, paid)
    for (const number of cancelled) await w.edit(of[number]!.id, { cancelled: true })
    const { id, row } = of[moved]!
    expect((await w.send(id, w.planned(row, { count: 4, now: 500, each: 500, seen: planId }), PRESS)).status).toBe(201)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })
})
