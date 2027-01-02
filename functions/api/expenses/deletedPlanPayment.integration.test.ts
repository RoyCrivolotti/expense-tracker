// @vitest-environment node
/**
 * A payment deleted from a plan that goes on, over the real middleware, routes and SQL. A read of the ledger creates the
 * due payments of a plan on a card paid monthly, so each row is read again in the months that follow: the payment stays
 * gone, and the ones after it still come.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftBudgetMonth } from '#src/domain/engine/dates.ts'
import type { Transaction } from '#src/domain/types.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { emptyTables, restoreStatements, tablesOfDataset } from '#functions/_shared/restoreSql.ts'
import { OTHER, OWNER, createExpenseWorld, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import { beforeStatement } from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPost as postMany } from './transactions/bulk'

const DAYS = [PLAN_DAY, '2026-06-20', '2026-07-20']

function newWorld() {
  const sqlite = migratedDatabase()
  const d1 = sqliteD1(sqlite, newStats())
  return { sqlite, d1, w: createPlanWorld(sqlite, d1) }
}

let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let w: PlanWorld
beforeEach(() => {
  pinClock(PLAN_DAY)
  ;({ sqlite, d1, w } = newWorld())
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** What the ledger shows today, when it is opened again, and in each of the two months after. */
async function throughJuly(world: PlanWorld): Promise<Shown[][]> {
  const shown = [await world.ledger()]
  for (const day of DAYS) {
    pinClock(day)
    shown.push(await world.ledger())
  }
  return shown
}

/** The payments `numbers` of a plan of 20,00 € a month from March. */
const paid = (numbers: number[]) => numbers.map((n): Shown => [shiftBudgetMonth('2026-03', n - 1), 2_000, n])
const opened = ([may, june, july]: [number[], number[], number[]]) => [may, may, june, july].map(paid)

type Delete = (
  world: PlanWorld,
  ids: number[],
) => Promise<void>
const oneByOne: Delete = async (
  world,
  ids,
) => {
  for (const id of ids) expect((await world.drop(id)).status).toBe(200)
}
const inSelection: Delete = async (
  world,
  ids,
) => expect((await world.dropMany(ids)).status).toBe(200)
const WAYS: [string, Delete][] = [
  ['one by one', oneByOne],
  ['in a selection', inSelection],
]

describe('deleted from a plan of five from March, in May', () => {
  interface Case {
    account: 'card' | 'debit'
    on: number[]
    gone: number[]
    left: [may: number[], june: number[], july: number[]]
    through: number | null
  }
  const card = (
    on: number[],
    gone: number[],
    left: Case['left'],
    through: number,
  ): Case => ({ account: 'card', on, gone, left, through })
  const debit = (
    on: number[],
    gone: number[],
    left: number[],
  ): Case => ({ account: 'debit', on, gone, left: [left, left, left], through: null })

  describe.each<[string, Case]>([
    [
      'the first, on a card',
      card(
        [1, 2, 3],
        [1],
        [
          [2, 3],
          [2, 3, 4],
          [2, 3, 4, 5],
        ],
        1,
      ),
    ],
    [
      'the middle one, on a card',
      card(
        [1, 2, 3],
        [2],
        [
          [1, 3],
          [1, 3, 4],
          [1, 3, 4, 5],
        ],
        2,
      ),
    ],
    [
      'the newest, on a card',
      card(
        [1, 2, 3],
        [3],
        [
          [1, 2],
          [1, 2, 4],
          [1, 2, 4, 5],
        ],
        3,
      ),
    ],
    ['the two newest, on a card', card([1, 2, 3], [2, 3], [[1], [1, 4], [1, 4, 5]], 3)],
    ['the two newest, the later first, on a card', card([1, 2, 3], [3, 2], [[1], [1, 4], [1, 4, 5]], 3)],
    ['the first and the newest, on a card', card([1, 2, 3], [1, 3], [[2], [2, 4], [2, 4, 5]], 3)],
    [
      'one that is not due yet, on a card',
      card(
        [1, 2, 3, 4],
        [4],
        [
          [1, 2, 3],
          [1, 2, 3],
          [1, 2, 3, 5],
        ],
        4,
      ),
    ],
    [
      'the last of all, on a card',
      card(
        [1, 2, 3, 4, 5],
        [5],
        [
          [1, 2, 3, 4],
          [1, 2, 3, 4],
          [1, 2, 3, 4],
        ],
        5,
      ),
    ],
    ['the first, on a debit account', debit([1, 2, 3], [1], [2, 3])],
    ['the middle one, on a debit account', debit([1, 2, 3], [2], [1, 3])],
    ['the newest, on a debit account', debit([1, 2, 3], [3], [1, 2])],
    ['the two newest, on a debit account', debit([1, 2, 3], [2, 3], [1])],
    ['all of them, on a debit account', debit([1, 2, 3], [1, 2, 3], [])],
    ['the last of all, on a debit account', debit([1, 2, 3, 4, 5], [5], [1, 2, 3, 4])],
  ])('%s', (_which, { account, on, gone, left, through }) => {
    it.each(WAYS)('%s, it stays deleted and the plan goes on', async (_way, remove) => {
      const { of } = await w.onPlan({ accountId: w.mine[account] }, on)
      const [plan] = w.plans()
      await remove(
        w,
        gone.map((n) => of[n]!.id),
      )
      expect(w.plans()).toEqual([{ ...plan, created_through: through }])
      expect(await throughJuly(w)).toEqual(opened(left))
    })
  })

  it("leaves another plan of the person's, and another person's, as they were", async () => {
    const mine = await w.onPlan({}, [1, 2, 3])
    const other = await w.onPlan({ amountCents: 700 }, [1, 2])
    const theirs = w.sofa({ accountId: w.theirs.card, categoryId: w.theirs.category })
    await w.makePlan(w.planned(theirs), 'their-own-press-of-save', OTHER)
    await oneByOne(w, [mine.of[3]!.id])
    expect(w.plans()).toMatchObject([
      { id: mine.planId, created_through: 3 },
      { id: other.planId, created_through: null },
      { owner: OTHER, created_through: null },
    ])
  })
})

/** What a plan shows after `steps` when its newest payment was deleted first, beside one that kept it. */
async function besideOneThatKeptIt(
  over: Partial<Transaction>,
  numbers: number[],
  count: number,
  steps: (
    world: PlanWorld,
    planId: number,
  ) => Promise<unknown>,
) {
  const newest = numbers.at(-1)!
  const shownIn = async (remove: Delete) => {
    pinClock(PLAN_DAY)
    const { w: world } = newWorld()
    const { planId, of } = await world.onPlan(over, numbers, count)
    await remove(world, [of[newest]!.id])
    await steps(world, planId)
    return throughJuly(world)
  }
  const kept = await shownIn(async () => {})
  return {
    deleted: await shownIn(oneByOne),
    keptLessIt: kept.map((ledger) => ledger.filter(([, , number]) => number !== newest)),
  }
}

describe('the rest of the plan is what it would have been', () => {
  it.each<[string, Partial<Transaction>, number[], number]>([
    ['of two', { budgetMonth: '2026-04' }, [1, 2], 2],
    ['of three', { amountCents: 3_334 }, [1, 2], 3],
    ['of twelve, from its seventh', { amountCents: 837 }, [7, 8, 9], 12],
    ['of 120', { amountCents: 1 }, [1, 2, 3], 120],
    ['that began years ago', { budgetMonth: '2023-11', amountCents: 999 }, [30, 31], 36],
    ['that begins later', { budgetMonth: '2026-06' }, [1, 2], 4],
    ['of a refund', { type: 'refund', amountCents: 450 }, [1, 2, 3], 5],
    ['of an income', { type: 'income', amountCents: 90_000 }, [1, 2, 3], 5],
    ['of money put in an investment', { type: 'investment', amountCents: 7_777 }, [1, 2, 3], 5],
  ])('%s', async (_of, over, numbers, count) => {
    const { deleted, keptLessIt } = await besideOneThatKeptIt(over, numbers, count, () => w.ledger())
    expect(deleted).toEqual(keptLessIt)
  })

  it.each<[string, object[]]>([
    ['its amount', [{ amountCents: 2_750 }]],
    ['its day', [{ dueDayOfMonth: 31 }]],
    ['its day, to none', [{ dueDayOfMonth: null }]],
    ['its name', [{ description: 'Armchair' }]],
    ['its number of payments, up', [{ totalCount: 24 }]],
    ['its number of payments, down to the next', [{ totalCount: 4 }]],
    ['its number of payments, down to those it has', [{ totalCount: 3 }]],
    ['its number of payments, below the deleted one', [{ totalCount: 2 }]],
    ['its first month, one earlier', [{ anchorBudgetMonth: '2026-02' }]],
    ['its first month, one later', [{ anchorBudgetMonth: '2026-04' }]],
    ['its first payment here, to the third', [{ startInstallmentIndex: 3, totalCount: 5 }]],
    [
      'its first payment here and month, to the fourth',
      [{ startInstallmentIndex: 4, totalCount: 5, anchorBudgetMonth: '2026-06' }],
    ],
    ['it to completed, and to running again', [{ active: false }, { active: true }]],
    ['it to completed', [{ active: false }]],
  ])('after an edit of %s', async (_what, patches) => {
    const edit = async (
      world: PlanWorld,
      planId: number,
    ) => {
      for (const patch of patches) expect((await world.editPlan(planId, patch)).status).toBe(200)
    }
    const { deleted, keptLessIt } = await besideOneThatKeptIt({}, [1, 2, 3], 5, edit)
    expect(deleted).toEqual(keptLessIt)
  })

  it('does not let an edit of the plan set the number', async () => {
    const { planId, of } = await w.onPlan({}, [1, 2, 3])
    await oneByOne(w, [of[3]!.id])
    expect((await w.editPlan(planId, { createdThrough: null, amountCents: 2_000 })).status).toBe(200)
    expect(await w.ledger()).toEqual(paid([1, 2]))
  })
})

describe('a payment added by hand after the newest was deleted', () => {
  interface Added {
    gone: number[]
    month: string
    number: number
    left: [may: number[], june: number[], july: number[]]
  }
  it.each<[string, Added]>([
    [
      'puts the deleted one back',
      {
        gone: [3],
        month: '2026-05',
        number: 3,
        left: [
          [1, 2, 3],
          [1, 2, 3, 4],
          [1, 2, 3, 4, 5],
        ],
      },
    ],
    [
      'puts one of two back',
      {
        gone: [2, 3],
        month: '2026-04',
        number: 2,
        left: [
          [1, 2],
          [1, 2, 4],
          [1, 2, 4, 5],
        ],
      },
    ],
    [
      'is the later month’s, once',
      {
        gone: [3],
        month: '2026-06',
        number: 4,
        left: [
          [1, 2, 4],
          [1, 2, 4],
          [1, 2, 4, 5],
        ],
      },
    ],
  ])('%s', async (_what, { gone, month, number, left }) => {
    const { planId, of } = await w.onPlan({}, [1, 2, 3])
    await inSelection(
      w,
      gone.map((n) => of[n]!.id),
    )
    const row = { ...of[3]!.row, budgetMonth: month, date: `${month}-04` }
    await w.save({ ...row, planId, installmentIndex: number })
    expect(await throughJuly(w)).toEqual(opened(left))
  })

  it('can be deleted again', async () => {
    const { planId, of } = await w.onPlan({}, [1, 2, 3])
    await oneByOne(w, [of[3]!.id])
    const { id } = await w.save({ ...of[3]!.row, planId, installmentIndex: 3 })
    await oneByOne(w, [id])
    expect(await throughJuly(w)).toEqual(
      opened([
        [1, 2],
        [1, 2, 4],
        [1, 2, 4, 5],
      ]),
    )
  })
})

describe('two devices', () => {
  /** What a read finds the plans with, the payments on them, and a payment that it has found due. */
  const STATEMENTS: [string, RegExp][] = [
    ['before it finds the plans', /^SELECT p\.\* FROM installment_plans p/],
    ['between the plans and their payments', /^SELECT \* FROM transactions WHERE owner = \? AND plan_id/],
  ]
  it.each(STATEMENTS)('a read under way %s does not put it back', async (_when, statement) => {
    const { of } = await w.onPlan({}, [1, 2, 3])
    beforeStatement(d1, statement, () => oneByOne(w, [of[3]!.id]))
    await w.ledger()
    expect(await w.ledger()).toEqual(paid([1, 2]))
  })

  it('a read under way with the next month’s payment adds that one alone', async () => {
    const { of } = await w.onPlan({}, [1, 2, 3])
    pinClock(DAYS[1]!)
    beforeStatement(d1, /^INSERT INTO transactions[\s\S]*ON CONFLICT/, () => oneByOne(w, [of[3]!.id]))
    await w.ledger()
    expect(await w.ledger()).toEqual(paid([1, 2, 4]))
  })

  it('one that was offline for a month deletes the payment that is no longer the newest', async () => {
    const { of } = await w.onPlan({}, [1, 2, 3])
    pinClock(DAYS[1]!)
    expect(await w.ledger()).toEqual(paid([1, 2, 3, 4]))
    await oneByOne(w, [of[3]!.id])
    expect(await w.ledger()).toEqual(paid([1, 2, 4]))
  })

  it('a delete that is sent again changes nothing more', async () => {
    const { of } = await w.onPlan({}, [1, 2, 3])
    await oneByOne(w, [of[3]!.id])
    const once = w.held()
    await oneByOne(w, [of[3]!.id, of[3]!.id])
    await inSelection(w, [of[3]!.id])
    expect(w.held()).toEqual(once)
  })
})

it('an import that is refused part way leaves the plan to create what it would have', async () => {
  const { planId, of } = await w.onPlan({}, [1, 2, 3])
  const plans = w.plans()
  const june = { ...of[3]!.row, budgetMonth: '2026-06', date: '2026-06-04', planId, installmentIndex: 4 }
  const body = { transactions: [june, june] }
  expect((await w.world.call(postMany, { method: 'POST', body })).status).toBe(400)
  expect(w.plans()).toEqual(plans)
  expect(await throughJuly(w)).toEqual(
    opened([
      [1, 2, 3],
      [1, 2, 3, 4],
      [1, 2, 3, 4, 5],
    ]),
  )
})

it('stays deleted in a ledger that was restored from its backup', async () => {
  const { of } = await w.onPlan({}, [1, 2, 3])
  await oneByOne(w, [of[3]!.id])
  const tables = { ...emptyTables(), ...tablesOfDataset(await w.world.dataset()) }
  const restored = migratedDatabase()
  const world = createExpenseWorld(restored, sqliteD1(restored, newStats()))
  restoreStatements(OWNER, tables).forEach((sql) => restored.exec(sql))
  pinClock(DAYS[1]!)
  const { transactions } = await world.dataset()
  expect(transactions.map((t) => t.installmentIndex).sort()).toEqual([1, 2, 4])
})

describe('on a database without the column', () => {
  const ADDED: Shown = ['2026-05', 10_000, null]
  async function without() {
    const { of } = await w.onPlan({}, [1, 2, 3])
    const { id } = await w.save()
    sqlite.exec('ALTER TABLE installment_plans DROP COLUMN created_through')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    return { newest: of[3]!.id, id }
  }

  it.each(WAYS)('a payment is not deleted %s, and nothing changes', async (_way, remove) => {
    const { newest } = await without()
    const before = w.held()
    await expect(remove(w, [newest])).rejects.toThrow()
    expect(w.held()).toEqual(before)
  })

  it('reads, adds and edits go on, and the due payment waits for the column', async () => {
    const { id } = await without()
    expect((await w.edit(id, { amountCents: 500 })).status).toBe(200)
    await w.save()
    pinClock(DAYS[1]!)
    const now = [...paid([1, 2]), ADDED, ...paid([3]), ['2026-05', 500, null]]
    expect(await w.ledger()).toEqual(now)
    sqlite.exec('ALTER TABLE installment_plans ADD COLUMN created_through INTEGER')
    expect(await w.ledger()).toEqual([...now, ...paid([4])])
  })
})
