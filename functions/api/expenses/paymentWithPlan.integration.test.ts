// @vitest-environment node
/**
 * A new payment saved together with its plan, over the real middleware, route and SQL: what the ledger holds after it.
 * `paymentWithPlanRepeats` has the request sent again, late or stopped, and `paymentWithPlanRefused` what it refuses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedWithPlan } from '#src/domain/data/planForPayment.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OWNER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_CASES } from '#functions/_shared/testing/planCases.ts'
import { PLAN_COMBINATIONS } from '#functions/_shared/testing/planCombinations.ts'
import { PLAN_DAY, createPlanWorld, inMonth, type PlanWorld } from '#functions/_shared/testing/planWorld.ts'

const PRESS = 'one-press-of-add'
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

describe('a new payment with its plan', () => {
  it.each(PLAN_CASES)('has one payment a month for %s', async (_what, { account, over, asked, ledger, active }) => {
    const row = w.sofa({ ...over, accountId: w.mine[account] })
    const response = await w.add(w.bought(row, asked), PRESS)
    expect(response.status).toBe(201)
    const { transaction, plan } = await response.json<SavedWithPlan>()
    const link = { planId: plan!.id, installmentIndex: asked.at, amountCents: asked.now }
    expect(transaction).toMatchObject({ ...row, ...link })
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toMatchObject([{ id: plan!.id, active: Number(active), total_count: asked.count }])
  })
})

describe('ends as an older page’s plan and then payment do when nothing reads between them', () => {
  it.each(PLAN_COMBINATIONS)(
    '$shape over $count from $month on $account',
    async ({ over, share, account, month, count }) => {
      const [once, older] = [w, open()]
      const row = once.sofa({ ...over, ...inMonth(month), accountId: once.mine[account], flagId: once.mine.flag })
      const body = once.bought(row, { count, ...share(row.amountCents, count) })
      expect((await once.add(body, PRESS)).status).toBe(201)

      const plan = await (await older.makePlan(body, PRESS)).json<{ id: number }>()
      expect((await older.addToPlan(body, plan.id, PRESS)).status).toBe(201)
      expect(await once.readings()).toEqual(await older.readings())
    },
  )
})

describe('the payment that comes with it', () => {
  it('is saved whole: its note, its flag and the flag’s label, and a name for the suggestions', async () => {
    const row = { ...w.sofa({ description: 'Sófa  Azul', notes: 'Blue' }), flagId: w.mine.flag }
    const { transaction } = await (await w.add(w.bought(row), PRESS)).json<SavedWithPlan>()
    expect(transaction).toMatchObject({ ...row, amountCents: 3_334, labelIds: [w.mine.label] })
    await w.save(row)
    const [planned, plain] = w.rows()
    expect(planned!.description_norm).toBe(plain!.description_norm)
  })

  it('takes its place beside the plans and payments that are there, which stay as they were', async () => {
    await w.onPlan({}, [1, 2, 3])
    await w.save()
    const [plans, rows] = [w.plans(), w.rows()]
    const { transaction, plan } = await (await w.add(w.bought(w.sofa()), PRESS)).json<SavedWithPlan>()
    expect(w.plans().slice(0, -1)).toEqual(plans)
    expect(w.rows().slice(0, -1)).toEqual(rows)
    expect(w.rows().at(-1)).toMatchObject({ id: transaction.id, plan_id: plan!.id, installment_index: 1 })
  })

  it('completes its own plan and no other, such as a finished one that was made active again', async () => {
    const { planId } = await w.onPlan({}, [4, 5])
    expect((await w.editPlan(planId, { active: true })).status).toBe(200)
    await w.add(w.bought(w.sofa(), { count: 3, at: 3 }), PRESS)
    expect(w.plans()).toMatchObject([
      { id: planId, active: 1 },
      { total_count: 3, active: 0 },
    ])
  })

  it('is taken with fields no payment or plan has, which are left out, the owner among them', async () => {
    const extra = { owner: 'sam@example.com', id: 77, requestKey: 'another', settledBy: 5 }
    const body = w.bought(w.sofa())
    const wider = { ...extra, payment: { ...body.payment, ...extra }, plan: { ...body.plan, ...extra } }
    expect((await w.add(wider, PRESS)).status).toBe(201)
    expect(w.rows()).toMatchObject([{ owner: OWNER, id: 1, settled_by: null }])
    expect(w.plans()).toMatchObject([{ owner: OWNER, id: w.rows()[0]!.plan_id }])
    expect(w.plans()[0]!.id).not.toBe(77)
  })
})
