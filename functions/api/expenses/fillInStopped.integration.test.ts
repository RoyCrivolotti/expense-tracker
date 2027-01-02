// @vitest-environment node
/**
 * A read of the ledger that has begun to fill in a card plan's due payments when the plan ends, over the real
 * middleware, routes and SQL: it adds none to a plan that is not there or not running any more.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import { beforeStatement } from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPatch as patchPlan } from './installment-plans/[id]'

let d1: D1Database
let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  const sqlite = migratedDatabase()
  d1 = sqliteD1(sqlite, newStats())
  w = createPlanWorld(sqlite, d1)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type End = (
  id: number,
  planId: number,
) => Promise<Response>
/** What a read adds a payment that it has found due with. */
const FILLS_IN = /^INSERT INTO transactions[\s\S]*ON CONFLICT/
const OFF: Shown[] = [['2026-03', 2_000, null]]

it.each<[string, End, Shown[], number]>([
  ['its only payment is taken off it', (id) => w.edit(id, { planId: null }), OFF, 0],
  ['its only payment is deleted', (id) => w.drop(id), [], 0],
  ['its only payment is deleted in a selection', (id) => w.dropMany([id]), [], 0],
  [
    'it is deleted',
    (
      _id,
      planId,
    ) => w.dropPlan(planId),
    OFF,
    0,
  ],
  [
    'it is completed',
    (
      _id,
      planId,
    ) => w.world.call(patchPlan, { method: 'PATCH', params: { id: `${planId}` }, body: { active: false } }),
    [['2026-03', 2_000, 1]],
    1,
  ],
])('adds no payment to a plan when %s in between', async (_what, end, ledger, plans) => {
  const { planId, of } = await w.onPlan({}, [1])
  const ended: number[] = []
  beforeStatement(d1, FILLS_IN, async () => ended.push((await end(of[1]!.id, planId)).status))
  expect(await w.ledger()).toEqual(ledger)
  expect(await w.ledger()).toEqual(ledger)
  expect(ended).toEqual([200])
  expect(w.plans()).toHaveLength(plans)
})

it('goes on with a plan that still runs, each payment once, when another read fills it in first', async () => {
  await w.onPlan({}, [1])
  beforeStatement(d1, FILLS_IN, () => w.ledger())
  const ledger: Shown[] = [
    ['2026-03', 2_000, 1],
    ['2026-04', 2_000, 2],
    ['2026-05', 2_000, 3],
  ]
  await w.ledger()
  expect(await w.ledger()).toEqual(ledger)
})
