// @vitest-environment node
/**
 * A payment cancelled on a plan, over the real middleware, routes and SQL. It keeps its number and does not count, and on
 * a card paid monthly the payments after it still come in the months that follow.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld } from '#functions/_shared/testing/planWorld.ts'

let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  const sqlite = migratedDatabase()
  w = createPlanWorld(sqlite, sqliteD1(sqlite, newStats()))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The numbers on the plan when the ledger is opened today, again, and in each of the two months after. */
async function throughJuly() {
  const shown: (number | null)[][] = []
  for (const day of [PLAN_DAY, PLAN_DAY, '2026-06-20', '2026-07-20']) {
    pinClock(day)
    shown.push((await w.ledger()).map(([, , number]) => number))
  }
  return shown
}
const cancelledNow = () =>
  w
    .rows()
    .filter((row) => row.cancelled === 1)
    .map((row) => row.installment_index)

interface Case {
  account: 'card' | 'debit'
  on: number[]
  cancelled: number[]
  shown: [may: number[], june: number[], july: number[]]
  /** Whether the plan is still going in July, when its fifth payment has come. */
  active: number
}
const ON_CARD: Case['shown'] = [
  [1, 2, 3],
  [1, 2, 3, 4],
  [1, 2, 3, 4, 5],
]
it.each<[string, Case]>([
  ['the first, on a card', { account: 'card', on: [1, 2, 3], cancelled: [1], shown: ON_CARD, active: 0 }],
  ['the middle one, on a card', { account: 'card', on: [1, 2, 3], cancelled: [2], shown: ON_CARD, active: 0 }],
  ['the newest, on a card', { account: 'card', on: [1, 2, 3], cancelled: [3], shown: ON_CARD, active: 0 }],
  ['the two newest, on a card', { account: 'card', on: [1, 2, 3], cancelled: [2, 3], shown: ON_CARD, active: 0 }],
  ['all of them, on a card', { account: 'card', on: [1, 2, 3], cancelled: [1, 2, 3], shown: ON_CARD, active: 0 }],
  ['the only one, on a card', { account: 'card', on: [1], cancelled: [1], shown: ON_CARD, active: 0 }],
  [
    'the newest, on a debit account',
    {
      account: 'debit',
      on: [1, 2, 3],
      cancelled: [3],
      shown: [
        [1, 2, 3],
        [1, 2, 3],
        [1, 2, 3],
      ],
      active: 1,
    },
  ],
])('cancelled in May, on a plan of five from March: %s', async (_which, { account, on, cancelled, shown, active }) => {
  const { of } = await w.onPlan({ accountId: w.mine[account] }, on)
  for (const number of cancelled) expect((await w.edit(of[number]!.id, { cancelled: true })).status).toBe(200)
  const [may, june, july] = shown
  expect(await throughJuly()).toEqual([may, may, june, july])
  expect(cancelledNow()).toEqual(cancelled)
  expect(w.plans()).toMatchObject([{ active, created_through: null }])
})

it.each<[string, (id: number) => Promise<Response>, (number | null)[][], number[]]>([
  [
    'brought back',
    (id) => w.edit(id, { cancelled: false }),
    [
      [1, 2, 3],
      [1, 2, 3, 4],
      [1, 2, 3, 4, 5],
    ],
    [],
  ],
  [
    'deleted',
    (id) => w.drop(id),
    [
      [1, 2],
      [1, 2, 4],
      [1, 2, 4, 5],
    ],
    [],
  ],
])('cancelled and then %s, the newest is there as often as that leaves it', async (_what, then, shown, cancelled) => {
  const { of } = await w.onPlan({}, [1, 2, 3])
  await w.edit(of[3]!.id, { cancelled: true })
  expect((await then(of[3]!.id)).status).toBe(200)
  const [may, june, july] = shown
  expect(await throughJuly()).toEqual([may, may, june, july])
  expect(cancelledNow()).toEqual(cancelled)
})

it('goes on after a cancelled payment that is then taken off the plan', async () => {
  const { of } = await w.onPlan({}, [1, 2, 3])
  await w.edit(of[3]!.id, { cancelled: true })
  await w.edit(of[3]!.id, { planId: null })
  expect(await throughJuly()).toEqual([
    [1, 2, null],
    [1, 2, null],
    [1, 2, null, 4],
    [1, 2, null, 4, 5],
  ])
})

it('goes on when the newest is deleted and the one before it cancelled', async () => {
  const { of } = await w.onPlan({}, [1, 2, 3])
  await w.drop(of[3]!.id)
  await w.edit(of[2]!.id, { cancelled: true })
  expect(await throughJuly()).toEqual([
    [1, 2],
    [1, 2],
    [1, 2, 4],
    [1, 2, 4, 5],
  ])
})

it('creates nothing after the last payment, cancelled or not', async () => {
  const { of } = await w.onPlan({}, [1, 2, 3], 3)
  await w.edit(of[3]!.id, { cancelled: true })
  expect(await throughJuly()).toEqual([1, 2, 3, 4].map(() => [1, 2, 3]))
})
