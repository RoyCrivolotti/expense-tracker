// @vitest-environment node
/**
 * A new payment and its plan asked for more than once, at the same time as something else, or stopped on the way, over
 * the real middleware, routes and SQL. Whatever happens, one press of Add is one payment on one plan, or nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaymentWithPlan, SavedWithPlan } from '#src/domain/data/planForPayment.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, inMonth, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import {
  aroundSavingBatches,
  beforeStatement,
  meetBeforeSaving,
  stopSavingAfter,
} from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPatch as patchPlan } from './installment-plans/[id]'

const [PRESS, LATER] = ['one-press-of-add', 'a-later-press-of-add']

let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let w: PlanWorld
function start(through?: string): void {
  sqlite = migratedDatabase(through)
  d1 = sqliteD1(sqlite, newStats())
  w = createPlanWorld(sqlite, d1)
}
beforeEach(() => {
  pinClock(PLAN_DAY)
  start()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const ONE: Shown = ['2026-05', 3_334, 1]
const FROM_MARCH: Shown[] = [
  ['2026-03', 3_334, 1],
  ['2026-04', 3_333, 2],
  ['2026-05', 3_333, 3],
]
const sofa = (
  account: 'card' | 'debit' = 'card',
  month = '2026-05',
) => w.bought(w.sofa({ accountId: w.mine[account], ...inMonth(month) }))
const addIt = async (
  body: PaymentWithPlan,
  key = PRESS,
) => (await w.add(body, key)).json<SavedWithPlan>()

describe('the same request again', () => {
  it('changes nothing and gives the same answer, with a read of the ledger after each', async () => {
    const answer = await addIt(sofa())
    await w.ledger()
    const before = w.held()
    for (let i = 0; i < 3; i += 1) {
      const again = await w.add(sofa(), PRESS)
      expect([again.status, await again.json(), await w.ledger()]).toEqual([201, answer, [ONE]])
    }
    expect(w.held()).toEqual(before)
  })

  interface Change {
    account: 'card' | 'debit'
    /** What another device does after both are saved. */
    does: (
      id: number,
      planId: number,
    ) => Promise<Response>
    answer: object
    ledger: Shown[]
    plans: number
  }
  const offPlan = expect.not.objectContaining({ planId: expect.anything() as unknown }) as unknown
  it.each<[string, Change]>([
    [
      'the payment was edited',
      {
        account: 'card',
        does: (id) => w.edit(id, { amountCents: 77, description: 'Chair' }),
        answer: { transaction: { amountCents: 77, description: 'Chair' }, plan: { totalCount: 3 } },
        ledger: [['2026-05', 77, 1]],
        plans: 1,
      },
    ],
    [
      'the plan was edited',
      {
        account: 'card',
        does: (
          _id,
          planId,
        ) =>
          w.world.call(patchPlan, {
            method: 'PATCH',
            params: { id: `${planId}` },
            body: { description: 'Chair', totalCount: 9 },
          }),
        answer: { transaction: { installmentIndex: 1 }, plan: { description: 'Chair', totalCount: 9 } },
        ledger: [ONE],
        plans: 1,
      },
    ],
    [
      'the payment was taken off the plan, which a card does not keep',
      {
        account: 'card',
        does: (id) => w.edit(id, { planId: null }),
        answer: { transaction: offPlan, plan: null },
        ledger: [['2026-05', 3_334, null]],
        plans: 0,
      },
    ],
    [
      'the payment was taken off the plan, which a debit account keeps',
      {
        account: 'debit',
        does: (id) => w.edit(id, { planId: null }),
        answer: { transaction: offPlan, plan: null },
        ledger: [['2026-05', 3_334, null]],
        plans: 1,
      },
    ],
    [
      'the plan was deleted',
      {
        account: 'card',
        does: (
          _id,
          planId,
        ) => w.dropPlan(planId),
        answer: { transaction: offPlan, plan: null },
        ledger: [['2026-05', 3_334, null]],
        plans: 0,
      },
    ],
    [
      'the payment was moved to another plan',
      {
        account: 'card',
        does: async (
          id,
          seen,
        ) => w.send(id, w.planned(w.sofa(), { count: 5, now: 2_000, each: 2_000, seen }), LATER),
        answer: { transaction: { amountCents: 2_000 }, plan: { totalCount: 5 } },
        ledger: [['2026-05', 2_000, 1]],
        plans: 1,
      },
    ],
  ])('is answered with what is there now, and changes nothing, when %s since', async (_what, change) => {
    const { transaction, plan } = await addIt(sofa(change.account))
    expect((await change.does(transaction.id, plan!.id)).ok).toBe(true)
    const before = w.held()
    const again = await w.add(sofa(change.account), PRESS)
    expect([again.status, await again.json()]).toEqual([201, expect.objectContaining({})])
    expect(await addIt(sofa(change.account))).toMatchObject(change.answer)
    expect(w.held()).toEqual(before)
    expect(await w.ledger()).toEqual(change.ledger)
    expect(w.plans()).toHaveLength(change.plans)
  })

  // A payment deleted since is not remembered, so the request adds it. Its plan may have stayed, with later payments.
  it.each<[string, { account: 'card' | 'debit'; month: string; left: Shown[]; ledger: Shown[] }]>([
    ['the only one, on a card', { account: 'card', month: '2026-05', left: [], ledger: [ONE] }],
    ['the only one, on a debit account', { account: 'debit', month: '2026-05', left: [], ledger: [ONE] }],
    [
      'the first of three that are due, on a card',
      { account: 'card', month: '2026-03', left: FROM_MARCH.slice(1), ledger: FROM_MARCH },
    ],
  ])('puts back a payment that was deleted since, on one plan: %s', async (_what, { account, month, left, ledger }) => {
    const { transaction } = await addIt(sofa(account, month))
    await w.ledger()
    await w.drop(transaction.id)
    expect(await w.ledger()).toEqual(left)
    const answer = await addIt(sofa(account, month))
    expect(answer.transaction).toMatchObject({ amountCents: 3_334, installmentIndex: 1, planId: answer.plan!.id })
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(1)
    expect(await addIt(sofa(account, month))).toMatchObject({ transaction: { id: answer.transaction.id } })
    expect(await w.ledger()).toEqual(ledger)
  })

  it('completes the plan again that it puts the last payment back on', async () => {
    const last = () => w.bought(w.sofa({ accountId: w.mine.debit }), { count: 2, at: 2, now: 5_000, each: 5_000 })
    const { transaction, plan } = await addIt(last())
    await w.drop(transaction.id)
    const reopened = { method: 'PATCH', params: { id: `${plan!.id}` }, body: { active: true } }
    await w.world.call(patchPlan, reopened)
    expect(await addIt(last())).toMatchObject({ plan: { id: plan!.id, active: false } })
  })

  it('is refused when the payment was deleted and its place taken since, and adds none', async () => {
    const { transaction, plan } = await addIt(sofa('debit'))
    await w.drop(transaction.id)
    await w.addToPlan(sofa('debit'), plan!.id, LATER)
    const before = w.held()
    const response = await w.add(sofa('debit'), PRESS)
    const said = { error: 'Installment already recorded for this index' }
    expect([response.status, await response.json()]).toEqual([400, said])
    expect(w.held()).toEqual(before)
  })

  interface Gone {
    account: 'card' | 'debit'
    /** The statement the deletion lands right before. */
    before: RegExp
    deletes: (saved: SavedWithPlan) => Promise<unknown>
    /** What each sending is answered with: not a refusal, which would say that nothing was saved. */
    answers: number[]
    ledger: Shown[]
    plans: number
  }
  const READS_THE_PAYMENT = /FROM transactions t[\s\S]*WHERE t\.owner = \? AND t\.id/
  const READS_THE_PLAN = /^SELECT \* FROM installment_plans WHERE id/
  const payment: Gone['deletes'] = ({ transaction }) => w.drop(transaction.id)
  const plan: Gone['deletes'] = (saved) => w.dropPlan(saved.plan!.id)
  it.each<[string, Gone]>([
    [
      'the payment, on a card',
      {
        account: 'card',
        before: READS_THE_PAYMENT,
        deletes: payment,
        answers: [500, 201],
        ledger: [ONE],
        plans: 1,
      },
    ],
    [
      'the payment, on a debit account',
      {
        account: 'debit',
        before: READS_THE_PAYMENT,
        deletes: payment,
        answers: [500, 201],
        ledger: [ONE],
        plans: 1,
      },
    ],
    [
      'the plan',
      {
        account: 'card',
        before: READS_THE_PLAN,
        deletes: plan,
        answers: [201, 201],
        ledger: [['2026-05', 3_334, null]],
        plans: 0,
      },
    ],
  ])('leaves one payment when another device deletes %s while it is answered', async (_what, gone) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const saved = await addIt(sofa(gone.account))
    beforeStatement(d1, gone.before, () => gone.deletes(saved))
    const statuses: number[] = []
    for (let i = 0; i < 2; i += 1) statuses.push((await w.add(sofa(gone.account), PRESS)).status)
    expect(statuses).toEqual(gone.answers)
    expect(await w.ledger()).toEqual(gone.ledger)
    expect(w.plans()).toHaveLength(gone.plans)
  })

  it('makes both anew when the plan it kept is deleted while it is looked for', async () => {
    const { transaction, plan } = await addIt(sofa('debit'))
    await w.drop(transaction.id)
    beforeStatement(d1, READS_THE_PLAN, () => w.dropPlan(plan!.id))
    expect((await w.add(sofa('debit'), PRESS)).status).toBe(201)
    expect(await w.ledger()).toEqual([ONE])
    expect(w.plans()).toMatchObject([{ id: w.rows()[0]!.plan_id }])
  })

  it.each<[string, (body: PaymentWithPlan) => PaymentWithPlan]>([
    ['one more instalment', (body) => ({ ...body, plan: { ...body.plan, totalCount: 4 } })],
    ['another amount', (body) => ({ ...body, payment: { ...body.payment, amountCents: 1 } })],
    ['a note', (body) => ({ ...body, payment: { ...body.payment, notes: 'Blue' } })],
  ])('with %s is refused with what it had saved', async (_what, change) => {
    const answer = await addIt(sofa())
    const before = w.held()
    const refused = await w.add(change(sofa()), PRESS)
    const said = expect.objectContaining({ code: 'saved-differently', saved: answer }) as unknown
    expect([refused.status, await refused.json()]).toEqual([409, said])
    expect(w.held()).toEqual(before)
  })

  it('with something else is refused with the plan alone where the payment was deleted since', async () => {
    const { transaction, plan } = await addIt(sofa('debit'))
    await w.drop(transaction.id)
    const before = w.held()
    const refused = await w.add(sofa('debit', '2026-04'), PRESS)
    const said = expect.objectContaining({ code: 'saved-differently', saved: plan }) as unknown
    expect([refused.status, await refused.json()]).toEqual([409, said])
    expect(w.held()).toEqual(before)
  })

  it('is another request than a plan alone or a payment alone under its key', async () => {
    const { plan } = await addIt(sofa())
    const before = w.held()
    expect((await w.makePlan(sofa(), PRESS)).status).toBe(409)
    expect((await w.addToPlan(sofa(), plan!.id, PRESS)).status).toBe(409)
    expect(w.held()).toEqual(before)
  })

  it('is another person’s own request under the same key', async () => {
    await w.add(sofa(), PRESS)
    const theirs = w.bought(w.sofa({ accountId: w.theirs.card, categoryId: w.theirs.category }))
    expect((await w.add(theirs, PRESS, OTHER)).status).toBe(201)
    expect(await w.ledger()).toEqual([ONE])
    expect(w.plans().map((row) => row.owner)).toEqual(w.rows().map((row) => row.owner))
    expect(w.plans()).toHaveLength(2)
  })
})

describe('two devices', () => {
  it.each<[string, string[], Shown[]]>([
    ['two of one press', [PRESS, PRESS], [ONE]],
    ['three of one press', [PRESS, PRESS, PRESS], [ONE]],
    ['two presses, which are two purchases', [PRESS, LATER], [ONE, ONE]],
    ['two of one press and another press', [PRESS, PRESS, LATER], [ONE, ONE]],
  ])('at the same time save each press once: %s', async (_what, keys, ledger) => {
    const waited = meetBeforeSaving(d1, keys.length)
    const all = await Promise.all(keys.map((key) => w.add(sofa(), key)))
    expect(waited()).toBe(keys.length)
    expect(all.map((response) => response.status)).toEqual(keys.map(() => 201))
    expect(await w.ledger()).toEqual(ledger)
    expect(new Set(w.rows().map((row) => row.plan_id)).size).toBe(ledger.length)
    expect(w.plans()).toHaveLength(ledger.length)
  })

  const sentAndDeleted = (account: 'card' | 'debit') => async () => {
    const { transaction } = await addIt(sofa(account))
    await w.drop(transaction.id)
  }
  interface Landing {
    account: 'card' | 'debit'
    lands: () => Promise<unknown>
    answers: number[]
    ledger: Shown[]
    plans: number
  }
  it.each<[string, Landing]>([
    ['a read', { account: 'card', lands: () => w.readings(), answers: [201, 201], ledger: [ONE], plans: 1 }],
    [
      'the same request',
      { account: 'card', lands: () => w.add(sofa(), PRESS), answers: [201, 201], ledger: [ONE], plans: 1 },
    ],
    [
      'the same request, its payment deleted, on a card',
      { account: 'card', lands: sentAndDeleted('card'), answers: [201, 201], ledger: [ONE], plans: 1 },
    ],
    [
      // The plan stayed, so this one's own is refused by the key. Not as a refusal: sent again, it uses that plan.
      'the same request, its payment deleted, on a debit account',
      { account: 'debit', lands: sentAndDeleted('debit'), answers: [500, 201], ledger: [ONE], plans: 1 },
    ],
    [
      'another purchase with its plan',
      { account: 'card', lands: () => w.add(sofa(), LATER), answers: [201, 201], ledger: [ONE, ONE], plans: 2 },
    ],
  ])('leave one payment of the press when %s lands just before it saves', async (_what, landing) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const lands = [landing.lands]
    aroundSavingBatches(d1, async (run) => {
      for (const land of lands.splice(0)) await land()
      return run()
    })
    const statuses: number[] = []
    for (let i = 0; i < 2; i += 1) statuses.push((await w.add(sofa(landing.account), PRESS)).status)
    expect(statuses).toEqual(landing.answers)
    expect(await w.ledger()).toEqual(landing.ledger)
    expect(w.plans()).toHaveLength(landing.plans)
  })

  it('leave one payment when one reads right before and after the other saves', async () => {
    const seen: Shown[][] = []
    aroundSavingBatches(d1, async (run) => {
      seen.push(await w.ledger())
      const results = await run()
      seen.push(await w.ledger())
      return results
    })
    await w.add(sofa('card', '2026-03'), PRESS)
    expect(seen).toEqual([[], FROM_MARCH])
    expect(await w.ledger()).toEqual(FROM_MARCH)
  })
})

describe('an older page, which sends the plan and then the payment', () => {
  /** What a page does: this request, or one of the three of a page opened before it existed. */
  type Act = () => Promise<Response>
  const OLD = 'the-press-of-an-old-page'
  let oldPlan = 0
  const now: Act = () => w.add(sofa(), PRESS)
  const oldPlans: Act = async () => {
    const response = await w.makePlan(sofa(), OLD)
    oldPlan = (await response.clone().json<{ id: number }>()).id
    return response
  }
  const oldAdds: Act = () => w.addToPlan(sofa(), oldPlan, OLD)
  const oldAddsWrong: Act = () => {
    const { payment, plan } = sofa()
    return w.addToPlan({ payment: { ...payment, flagId: 999_999 }, plan }, oldPlan, OLD)
  }
  const oldAddsAsAnotherReads: Act = () => {
    beforeStatement(d1, /^SELECT 1 AS ok FROM transactions WHERE owner = \? AND plan_id/, () => w.ledger())
    return oldAdds()
  }
  const oldTakesItBack: Act = () => w.dropPlan(oldPlan)
  const read: Act = async () => {
    await w.ledger()
    return new Response()
  }
  const LEFT: Shown = ['2026-05', 3_333, null]

  it.each<[string, { acts: Act[]; answers: number[]; ledger: Shown[]; plans: number }]>([
    ['alone', { acts: [oldPlans, oldAdds], answers: [201, 201], ledger: [ONE], plans: 1 }],
    [
      'alone, with a read in between',
      { acts: [oldPlans, read, oldAdds, oldAdds], answers: [201, 200, 201, 201], ledger: [ONE], plans: 1 },
    ],
    [
      'after a new one, for another purchase',
      { acts: [now, oldPlans, read, oldAdds], answers: [201, 201, 200, 201], ledger: [ONE, ONE], plans: 2 },
    ],
    [
      'before a new one, for another purchase',
      { acts: [oldPlans, read, oldAdds, now], answers: [201, 200, 201, 201], ledger: [ONE, ONE], plans: 2 },
    ],
    [
      'around a new one, for another purchase',
      { acts: [oldPlans, now, read, oldAdds, now], answers: [201, 201, 200, 201, 201], ledger: [ONE, ONE], plans: 2 },
    ],
    [
      'refused once a read filled its payment in, which stays, as before',
      { acts: [oldPlans, read, oldAddsWrong, oldTakesItBack], answers: [201, 200, 400, 200], ledger: [LEFT], plans: 0 },
    ],
    [
      'refused for a read while its payment was being saved, which stays too, as before',
      { acts: [oldPlans, oldAddsAsAnotherReads, oldTakesItBack], answers: [201, 400, 200], ledger: [LEFT], plans: 0 },
    ],
  ])('ends as it did: %s', async (_what, { acts, answers, ledger, plans }) => {
    const statuses: number[] = []
    for (const act of acts) statuses.push((await act()).status)
    expect(statuses).toEqual(answers)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })
})

describe('stopped on the way', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))

  const withFlag = () => {
    const { payment, plan } = sofa('debit')
    return { payment: { ...payment, flagId: w.mine.flag }, plan }
  }
  const labels = () => sqlite.prepare('SELECT * FROM transaction_labels').all().length
  const fresh = () => Promise.resolve()
  /** The plan is there from an earlier sending, and its payment was deleted. */
  const planLeft = async () => {
    const { transaction } = await addIt(withFlag())
    await w.drop(transaction.id)
  }
  const BOTH = ['the key', 'the month’s room', 'the plan', 'the payment', 'the last', 'the label']
  const PAYMENT = BOTH.filter((name) => name !== 'the plan')
  const stops = (
    what: string,
    first: () => Promise<void>,
    statements: string[],
  ) => ['nothing', ...statements].map((name, after) => ({ what, first, statements, name, after }))

  it.each([...stops('both', fresh, BOTH), ...stops('the payment, whose plan is there', planLeft, PAYMENT)])(
    'saves nothing of $what when the database fails after $name, and all of it once when it is sent again',
    async ({ first, statements, after }) => {
      await first()
      const before = w.held()
      const had = stopSavingAfter(d1, after)
      expect((await w.add(withFlag(), PRESS)).status).toBe(500)
      expect(had()).toBe(statements.length)
      expect(w.held()).toEqual(before)
      expect(await w.ledger()).toEqual([])

      expect((await w.add(withFlag(), PRESS)).status).toBe(201)
      expect((await w.add(withFlag(), PRESS)).status).toBe(201)
      expect(await w.ledger()).toEqual([ONE])
      expect([w.plans().length, labels()]).toEqual([1, 1])
    },
  )

  it('is never half done, whichever query fails, and once when it is sent again', async () => {
    w.world.clearLog()
    await w.add(withFlag(), PRESS)
    const queries = w.world.log.length
    expect(queries).toBeGreaterThan(BOTH.length)
    for (let failing = 1; failing <= queries; failing += 1) {
      start()
      let asked = 0
      w.world.intercept(() => {
        asked += 1
        expect(asked === failing, 'the database stops').toBe(false)
      })
      await w.add(withFlag(), PRESS).catch(() => undefined)
      w.world.intercept(() => undefined)
      expect(w.rows().map((row) => row.plan_id)).toEqual(w.plans().map((row) => row.id))
      expect((await w.add(withFlag(), PRESS)).status).toBe(201)
      expect(await w.ledger()).toEqual([ONE])
      expect([w.plans().length, labels()]).toEqual([1, 1])
    }
  })

  it('is answered when the database saved it and its own answer was lost', async () => {
    aroundSavingBatches(d1, async (run) => {
      await run()
      throw new Error('D1_ERROR: Network connection lost.')
    })
    expect((await w.add(sofa(), PRESS)).status).toBe(201)
    expect(await w.ledger()).toEqual([ONE])
  })
})

describe('without a key to know it by', () => {
  it.each<[string, string | undefined, () => Promise<Response>]>([
    ['a request with none', undefined, () => w.addWithoutKey(sofa())],
    ['a database without the migration', '0055', () => w.add(sofa(), PRESS)],
  ])('is saved each time it is sent, both or neither: %s', async (_what, through, send) => {
    start(through)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (let sent = 1; sent <= 2; sent += 1) {
      expect((await send()).status).toBe(201)
      expect(await w.ledger()).toEqual(new Array(sent).fill(ONE))
      expect(w.plans()).toHaveLength(sent)
    }
  })

  it('saves no plan when its payment cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    sqlite.exec("CREATE TRIGGER no_more BEFORE INSERT ON transactions BEGIN SELECT RAISE(ABORT, 'stopped'); END")
    expect((await w.addWithoutKey(sofa())).status).toBe(500)
    expect(w.plans()).toEqual([])
  })
})
