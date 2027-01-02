// @vitest-environment node
/**
 * A new plan for a saved payment that is asked for more than once, at the same time as something else, or stopped on the
 * way, over the real middleware, routes and SQL. Whatever happens, the payment is there once and on one plan at most.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BULK_REVISION_MESSAGE } from '#src/domain/data/bulkEdit.ts'
import type { PlanForPayment, PlannedPayment } from '#src/domain/data/planForPayment.ts'
import { applyMigration, migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import {
  aroundSavingBatches,
  beforeStatement,
  meetBeforeSaving,
  stopSavingAfter,
} from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPatch as patchPlan } from './installment-plans/[id]'

const [PRESS, LATER] = ['one-press-of-save', 'a-later-press-of-save']
const CHANGED = { error: BULK_REVISION_MESSAGE }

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

const SAVED: Shown[] = [['2026-05', 3_334, 1]]
const planIt = async (
  id: number,
  key = PRESS,
) => (await w.send(id, w.planned(w.sofa()), key)).json<PlannedPayment>()

describe('the same request again', () => {
  it('changes nothing and gives the same answer, with a read of the ledger after each', async () => {
    const { id } = await w.save()
    const answer = await planIt(id)
    await w.ledger()
    const before = w.held()
    for (let i = 0; i < 3; i += 1) {
      const again = await w.send(id, w.planned(w.sofa()), PRESS)
      expect([again.status, await again.json(), await w.ledger()]).toEqual([201, answer, SAVED])
    }
    expect(w.held()).toEqual(before)
  })

  interface Change {
    account: 'card' | 'debit'
    /** What another device does after the plan is saved. */
    does: (
      id: number,
      planId: number,
    ) => Promise<Response>
    answer: object
    ledger: Shown[]
  }
  it.each<[string, Change]>([
    [
      'the payment was edited',
      {
        account: 'card',
        does: (id) => w.edit(id, { amountCents: 77, description: 'Chair' }),
        answer: { transaction: { amountCents: 77, description: 'Chair' } },
        ledger: [['2026-05', 77, 1]],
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
        answer: { plan: { description: 'Chair', totalCount: 9 } },
        ledger: SAVED,
      },
    ],
    [
      'the payment was taken off the plan, which a debit account keeps',
      {
        account: 'debit',
        does: (id) => w.edit(id, { planId: null }),
        answer: { transaction: expect.not.objectContaining({ planId: expect.anything() as unknown }) as unknown },
        ledger: [['2026-05', 3_334, null]],
      },
    ],
  ])('is answered with what is there now, and changes nothing, when %s since', async (_what, change) => {
    const row = w.sofa({ accountId: w.mine[change.account] })
    const { id } = await w.save(row)
    const { plan } = await (await w.send(id, w.planned(row), PRESS)).json<PlannedPayment>()
    expect((await change.does(id, plan.id)).status).toBe(200)
    const before = w.held()
    const again = await w.send(id, w.planned(row), PRESS)
    expect(again.status).toBe(201)
    expect(await again.json()).toMatchObject(change.answer)
    expect(w.held()).toEqual(before)
    expect(await w.ledger()).toEqual(change.ledger)
  })

  interface Ended {
    ends: (
      id: number,
      planId: number,
    ) => Promise<Response>
    key: string
  }
  const deleted: Ended['ends'] = (
    _id,
    planId,
  ) => w.dropPlan(planId)
  const emptied: Ended['ends'] = (id) => w.edit(id, { planId: null })
  it.each<[string, Ended]>([
    ['deleted since, for the same press', { ends: deleted, key: PRESS }],
    ['deleted since, for a later one', { ends: deleted, key: LATER }],
    ['emptied since, for the same press', { ends: emptied, key: PRESS }],
    ['emptied since, for a later one', { ends: emptied, key: LATER }],
  ])('makes a plan again that was %s, with the edit it came with', async (_what, { ends, key }) => {
    const { id } = await w.save()
    const { plan } = await planIt(id)
    await ends(id, plan.id)
    await w.edit(id, { amountCents: 1, description: 'Chair' })
    expect(await w.ledger()).toEqual([['2026-05', 1, null]])
    expect(await planIt(id, key)).toMatchObject({ transaction: { id, amountCents: 3_334, description: 'Sofa' } })
    expect(await w.ledger()).toEqual(SAVED)
    expect(w.plans()).toHaveLength(1)
  })

  it.each([
    ['the same press', PRESS],
    ['a later one', LATER],
  ])('is not found when the payment was deleted since, and adds none, for %s', async (_what, key) => {
    const row = w.sofa({ accountId: w.mine.debit })
    const { id } = await w.save(row)
    await w.send(id, w.planned(row), PRESS)
    await w.drop(id)
    const before = w.held()
    const response = await w.send(id, w.planned(row), key)
    expect([response.status, await response.json()]).toEqual([404, { error: 'Transaction not found' }])
    expect(w.held()).toEqual(before)
  })

  it('is not found when the plan is deleted while it is being answered, and adds none', async () => {
    const { id } = await w.save()
    const { plan } = await planIt(id)
    beforeStatement(d1, /^SELECT \* FROM installment_plans WHERE id/, () => w.dropPlan(plan.id))
    expect((await w.send(id, w.planned(w.sofa()), PRESS)).status).toBe(404)
    expect(w.plans()).toEqual([])
    expect(await w.ledger()).toEqual([['2026-05', 3_334, null]])
  })

  it.each<[string, (body: PlanForPayment) => PlanForPayment]>([
    ['one more instalment', (body) => ({ ...body, plan: { ...body.plan, totalCount: 4 } })],
    ['another amount', (body) => ({ ...body, payment: { ...body.payment, amountCents: 1 } })],
    ['a field fewer', ({ payment: { date: _date, ...payment }, ...body }) => ({ ...body, payment })],
  ])('with %s is refused with what it had saved', async (_what, change) => {
    const { id } = await w.save()
    const answer = await planIt(id)
    const before = w.held()
    const refused = await w.send(id, change(w.planned(w.sofa())), PRESS)
    expect([refused.status, await refused.json()]).toEqual([
      409,
      expect.objectContaining({ code: 'saved-differently', saved: answer }),
    ])
    expect(w.held()).toEqual(before)
  })

  it('is the same one whatever plan the page shows by then', async () => {
    const { id } = await w.save()
    const answer = await planIt(id)
    const seen = w.planned(w.sofa(), { seen: answer.plan.id })
    expect(await (await w.send(id, seen, PRESS)).json()).toEqual(answer)
    expect(w.plans()).toHaveLength(1)
  })

  it('is another request for another payment, and for a plan alone', async () => {
    const [one, two] = [await w.save(), await w.save()]
    await planIt(one.id)
    const before = w.held()
    expect((await w.send(two.id, w.planned(w.sofa()), PRESS)).status).toBe(409)
    expect((await w.makePlan(w.planned(w.sofa()), PRESS)).status).toBe(409)
    expect(w.held()).toEqual(before)
  })
})

describe('asked for again in another way', () => {
  /** What a page does: this request, or one of the three of a page opened before it existed. */
  type Act = (id: number) => Promise<Response>
  let oldPlan = 0
  const now: Act = (id) => w.send(id, w.planned(w.sofa()), PRESS)
  const later: Act = (id) => w.send(id, w.planned(w.sofa()), LATER)
  const shown: Act = (id) => w.send(id, w.planned(w.sofa(), { seen: Number(w.rows()[0]!.plan_id) }), LATER)
  const oldPagePlans: Act = async () => {
    const response = await w.makePlan(w.planned(w.sofa()), 'the-press-of-an-old-page')
    oldPlan = (await response.clone().json<{ id: number }>()).id
    return response
  }
  const oldPageEdits: Act = (id) => w.edit(id, { ...w.planned(w.sofa()).payment, planId: oldPlan, installmentIndex: 1 })
  const oldPageTakesItBack: Act = () => w.dropPlan(oldPlan)

  interface Order {
    acts: Act[]
    answers: number[]
    ledger: Shown[]
    plans: number
  }
  it.each<[string, Order]>([
    [
      'again after a lost answer, or on a second page, where neither shows the plan',
      { acts: [now, later], answers: [201, 409], ledger: SAVED, plans: 1 },
    ],
    [
      'New plan where the page shows the one it is on',
      { acts: [now, shown], answers: [201, 201], ledger: SAVED, plans: 1 },
    ],
    [
      'both, one after the other',
      { acts: [now, later, shown, now], answers: [201, 409, 201, 409], ledger: SAVED, plans: 1 },
    ],
    [
      'on an old page after a new one',
      { acts: [now, oldPagePlans, oldPageEdits], answers: [201, 201, 200], ledger: SAVED, plans: 1 },
    ],
    [
      'on a new page after an old one',
      { acts: [oldPagePlans, oldPageEdits, now], answers: [201, 200, 409], ledger: SAVED, plans: 1 },
    ],
  ])('leaves one payment on one plan: %s', async (_what, { acts, answers, ledger, plans }) => {
    const { id } = await w.save()
    const statuses: number[] = []
    for (const act of acts) statuses.push((await act(id)).status)
    expect(statuses).toEqual(answers)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })

  // A page opened before this request existed sends a plan and then an edit until it is loaded again.
  it.each<[string, Order]>([
    ['nothing reads in between', { acts: [oldPagePlans, oldPageEdits], answers: [201, 200], ledger: SAVED, plans: 1 }],
  ])('ends for an old page as it did before, where %s', async (_what, { acts, answers, ledger, plans }) => {
    const { id } = await w.save()
    const statuses: number[] = []
    for (const act of acts) statuses.push((await act(id)).status)
    expect(statuses).toEqual(answers)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })

  it('ends for an old page as it did before, where a read fills its plan in before the edit', async () => {
    const { id } = await w.save()
    await oldPagePlans(id)
    await w.ledger()
    expect((await oldPageEdits(id)).status).toBe(400)
    await oldPageTakesItBack(id)
    expect(await w.ledger()).toEqual([
      ['2026-05', 10_000, null],
      ['2026-05', 3_333, null],
    ])
  })
})

describe('at the same time', () => {
  it.each<[string, string[], number[]]>([
    ['two of one press', [PRESS, PRESS], [201, 201]],
    ['three of one press', [PRESS, PRESS, PRESS], [201, 201, 201]],
    ['two presses', [PRESS, LATER], [201, 409]],
    ['three presses', [PRESS, LATER, 'one-more-press-of-save'], [201, 409, 409]],
    ['two of one press and another press', [PRESS, PRESS, LATER], [201, 201, 409]],
  ])('makes one plan of %s, each on its own device', async (_what, keys, answers) => {
    const { id } = await w.save()
    const waited = meetBeforeSaving(d1, keys.length)
    const all = await Promise.all(keys.map((key) => w.send(id, w.planned(w.sofa()), key)))
    expect(waited()).toBe(keys.length)
    expect(all.map((response) => response.status)).toEqual(answers)
    expect(await w.ledger()).toEqual(SAVED)
    expect(w.plans()).toHaveLength(1)
  })

  it.each<[string, (id: number) => Promise<unknown>, [number, object], Shown[]]>([
    ['a read', () => w.readings(), [201, {}], SAVED],
    ['an edit', (id) => w.edit(id, { notes: 'Blue' }), [201, { transaction: { notes: 'Blue' } }], SAVED],
    ['the payment’s deletion', (id) => w.drop(id), [404, { error: 'Transaction not found' }], []],
    [
      'an older page’s plan and edit',
      async (id) => {
        const plan = await (await w.makePlan(w.planned(w.sofa()), 'an-older-press-of-save')).json<{ id: number }>()
        await w.edit(id, { planId: plan.id, installmentIndex: 1, amountCents: 3_333 })
      },
      [409, CHANGED],
      [['2026-05', 3_333, 1]],
    ],
  ])('is right after %s that lands just before it saves', async (_what, lands, [status, answer], ledger) => {
    const { id } = await w.save()
    const landing = [lands]
    aroundSavingBatches(d1, async (run) => {
      for (const land of landing.splice(0)) await land(id)
      return run()
    })
    const response = await w.send(id, w.planned(w.sofa()), PRESS)
    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject(answer)
    expect(landing).toEqual([])
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(ledger.length)
  })
})

describe('stopped on the way', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))

  const STATEMENTS = [
    'the key',
    'the plan seen',
    'the cancelled ones left behind',
    'the plan left',
    'the number it keeps',
    'the plan',
    'the payment',
    'its place',
    'the last',
    'the label',
  ]
  const withFlag = () => ({ ...w.sofa(), flagId: w.mine.flag })

  it.each(['nothing', ...STATEMENTS].map((name, after) => [name, after] as const))(
    'saves nothing when the database fails after %s, and all of it once when it is sent again',
    async (_what, after) => {
      const { id } = await w.save()
      const before = w.held()
      const had = stopSavingAfter(d1, after)
      expect((await w.send(id, w.planned(withFlag()), PRESS)).status).toBe(500)
      expect(had()).toBe(STATEMENTS.length)
      expect(w.held()).toEqual(before)
      expect(await w.ledger()).toEqual([['2026-05', 10_000, null]])

      expect((await w.send(id, w.planned(withFlag()), PRESS)).status).toBe(201)
      expect((await w.send(id, w.planned(withFlag()), PRESS)).status).toBe(201)
      expect(await w.ledger()).toEqual(SAVED)
      expect([w.plans().length, sqlite.prepare('SELECT * FROM transaction_labels').all().length]).toEqual([1, 1])
    },
  )

  it('is never half done, whichever query fails, and once when it is sent again', async () => {
    const { id } = await w.save()
    w.world.clearLog()
    await w.send(id, w.planned(withFlag()), PRESS)
    const queries = w.world.log.length
    expect(queries).toBeGreaterThan(STATEMENTS.length)
    for (let failing = 1; failing <= queries; failing += 1) {
      start()
      const again = await w.save()
      let asked = 0
      w.world.intercept(() => {
        asked += 1
        expect(asked === failing, 'the database stops').toBe(false)
      })
      await w.send(again.id, w.planned(withFlag()), PRESS).catch(() => undefined)
      w.world.intercept(() => undefined)
      expect(w.plans()).toHaveLength(w.rows().filter((row) => row.plan_id !== null).length)
      expect((await w.send(again.id, w.planned(withFlag()), PRESS)).status).toBe(201)
      expect(await w.ledger()).toEqual(SAVED)
      expect(w.plans()).toHaveLength(1)
    }
  })

  it('is answered when the database saved it and its own answer was lost', async () => {
    const { id } = await w.save()
    aroundSavingBatches(d1, async (run) => {
      await run()
      throw new Error('D1_ERROR: Network connection lost.')
    })
    expect((await w.send(id, w.planned(w.sofa()), PRESS)).status).toBe(201)
    expect(await w.ledger()).toEqual(SAVED)
  })
})

it('with no key is saved, and told that the ledger changed when it is sent again', async () => {
  const { id } = await w.save()
  expect((await w.sendWithoutKey(id, w.planned(w.sofa()))).status).toBe(201)
  const again = await w.sendWithoutKey(id, w.planned(w.sofa()))
  expect([again.status, await again.json()]).toEqual([409, CHANGED])
  expect(await w.ledger()).toEqual(SAVED)
})

it('works on a database without the keys, as if none had been sent', async () => {
  start('0055')
  applyMigration(sqlite, '0057_created_through.sql')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const { id } = await w.save()
  expect((await w.send(id, w.planned(w.sofa()), PRESS)).status).toBe(201)
  expect(await w.ledger()).toEqual(SAVED)
})
