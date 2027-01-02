// @vitest-environment node
/**
 * A plan whose last payment is taken away, over the real middleware, routes and SQL. On a card paid monthly any read of
 * the ledger fills in a plan's due payments, so the plan has to go in the same write or the payment comes back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import type { Transaction } from '#src/domain/types.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'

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

type Take = (id: number) => Promise<Response>
const remove: Take = (id) => w.edit(id, { planId: null })
const removeAndRename: Take = (id) => w.edit(id, { planId: null, description: 'Armchair', notes: 'Blue' })
const drop: Take = (id) => w.drop(id)
const dropSelected: Take = (id) => w.dropMany([id])

const REMOVES: [string, Take][] = [
  ['Remove', remove],
  ['Remove in an edit of other fields', removeAndRename],
]
const DELETES: [string, Take][] = [
  ['Delete', drop],
  ['Delete in a selection', dropSelected],
]
const WAYS = [...REMOVES, ...DELETES]
const inMonth = (
  budgetMonth: string,
  amountCents: number,
): Partial<Transaction> => ({ budgetMonth, amountCents })

describe("the only payment of a card's plan", () => {
  interface Only {
    over: Partial<Transaction>
    at: number
    count: number
    off: Shown[]
  }
  describe.each<[string, Only]>([
    ['1 of 1', { over: inMonth('2026-05', 10_000), at: 1, count: 1, off: [['2026-05', 10_000, null]] }],
    ['1 of 2', { over: inMonth('2026-05', 5_000), at: 1, count: 2, off: [['2026-05', 5_000, null]] }],
    ['1 of 3, this month', { over: inMonth('2026-05', 3_334), at: 1, count: 3, off: [['2026-05', 3_334, null]] }],
    ['1 of 3, a past month', { over: inMonth('2026-03', 3_334), at: 1, count: 3, off: [['2026-03', 3_334, null]] }],
    ['1 of 3, a later month', { over: inMonth('2026-08', 3_334), at: 1, count: 3, off: [['2026-08', 3_334, null]] }],
    ['7 of 12', { over: inMonth('2026-05', 837), at: 7, count: 12, off: [['2026-05', 837, null]] }],
    ['12 of 12, a past month', { over: inMonth('2026-02', 833), at: 12, count: 12, off: [['2026-02', 833, null]] }],
    [
      '1 of 3 of a refund',
      { over: { ...inMonth('2026-04', 3_334), type: 'refund' }, at: 1, count: 3, off: [['2026-04', 3_334, null]] },
    ],
  ])('%s', (_of, { over, at, count, off }) => {
    it.each(REMOVES)('%s takes the plan with it and leaves the payment once', async (_way, take) => {
      const { of } = await w.onPlan(over, [at], count)
      expect((await take(of[at]!.id)).status).toBe(200)
      expect(w.plans()).toEqual([])
      expect(await w.ledger()).toEqual(off)
    })

    it.each(DELETES)('%s takes the plan with it and leaves nothing', async (_way, take) => {
      const { of } = await w.onPlan(over, [at], count)
      expect((await take(of[at]!.id)).status).toBe(200)
      expect(w.plans()).toEqual([])
      expect(await w.ledger()).toEqual([])
    })
  })
})

describe('a plan with cancelled payments, which a read fills in as if they were not there', () => {
  interface Cancelled {
    account: 'card' | 'debit'
    paid: number[]
    cancelled: number[]
    number: number
    /** What is left of the others, and how many plans. */
    others: Shown[]
    plans: number
    /** What a read fills in again, as it does for a plan that runs on. */
    again?: Shown[]
  }
  describe.each<[string, Cancelled]>([
    [
      'the other cancelled, on a card',
      { account: 'card', paid: [1, 2], cancelled: [2], number: 1, others: [['2026-04', 2_000, null]], plans: 0 },
    ],
    [
      'the other cancelled and before it, on a card',
      { account: 'card', paid: [1, 2], cancelled: [1], number: 2, others: [['2026-03', 2_000, null]], plans: 0 },
    ],
    [
      'two others cancelled, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        cancelled: [2, 3],
        number: 1,
        others: [
          ['2026-04', 2_000, null],
          ['2026-05', 2_000, null],
        ],
        plans: 0,
      },
    ],
    [
      'one of two others cancelled, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        cancelled: [2],
        number: 1,
        others: [
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, 3],
        ],
        plans: 1,
      },
    ],
    [
      'itself the cancelled one of two, on a card',
      {
        account: 'card',
        paid: [2, 3],
        cancelled: [2],
        number: 2,
        others: [['2026-04', 2_000, 3]],
        plans: 1,
        again: [['2026-05', 2_000, 4]],
      },
    ],
    [
      'the only one and cancelled, on a card',
      { account: 'card', paid: [1], cancelled: [1], number: 1, others: [], plans: 0 },
    ],
    [
      'the other cancelled, on a debit account',
      { account: 'debit', paid: [1, 2], cancelled: [2], number: 1, others: [['2026-04', 2_000, 2]], plans: 1 },
    ],
  ])('%s', (_of, { account, paid, cancelled, number, others, plans, again = [] }) => {
    async function takenBy(take: Take) {
      const { of } = await w.onPlan({ accountId: w.mine[account] }, paid)
      for (const each of cancelled) await w.edit(of[each]!.id, { cancelled: true })
      const { id, row } = of[number]!
      expect((await take(id)).status).toBe(200)
      const ledger = await w.ledger()
      expect(w.plans()).toHaveLength(plans)
      expect(await w.ledger()).toEqual(ledger)
      return { ledger, off: [[row.budgetMonth, 2_000, null]] as Shown[] }
    }

    it.each(REMOVES)('%s leaves it once, on no plan', async (_way, take) => {
      const { ledger, off } = await takenBy(take)
      expect(ledger).toEqual([...others, ...again, ...off].sort())
    })

    it.each(DELETES)('%s leaves the others', async (_way, take) => {
      const { ledger } = await takenBy(take)
      expect(ledger).toEqual([...others, ...again].sort())
    })
  })

  it('is left alone by an edit that cancels its only payment', async () => {
    const { planId, of } = await w.onPlan({}, [1])
    expect((await w.edit(of[1]!.id, { cancelled: true })).status).toBe(200)
    expect(w.plans()).toMatchObject([{ id: planId }])
    expect(w.rows()).toMatchObject([{ plan_id: planId, installment_index: 1, cancelled: 1 }])
  })

  it('goes, and the cancelled payment stays, when the last one is moved to another plan', async () => {
    const from = await w.onPlan({ amountCents: 3_334 }, [1, 2], 3)
    await w.edit(from.of[2]!.id, { cancelled: true })
    const to = await w.onPlan({ budgetMonth: '2026-04' }, [1, 2])
    expect((await w.edit(from.of[1]!.id, { planId: to.planId, installmentIndex: 5 })).status).toBe(200)
    expect(w.plans()).toMatchObject([{ id: to.planId }])
    expect(await w.ledger()).toEqual([
      ['2026-03', 3_334, 5],
      ['2026-04', 3_334, null],
      ['2026-04', 2_000, 1],
      ['2026-05', 2_000, 2],
    ])
  })
})

describe('a plan that stays', () => {
  interface Stays {
    account: 'card' | 'debit'
    paid: number[]
    number: number
    take: Take
    ledger: Shown[]
    /** The number the plan keeps, so that the payment is not created again. None on a debit account. */
    through?: number
  }
  it.each<[string, Stays]>([
    [
      'the first of two, deleted, on a card',
      {
        account: 'card',
        paid: [1, 2],
        number: 1,
        take: drop,
        through: 1,
        ledger: [
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, 3],
        ],
      },
    ],
    [
      'the first of three, taken off, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        number: 1,
        take: remove,
        through: 1,
        ledger: [
          ['2026-03', 2_000, null],
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, 3],
        ],
      },
    ],
    [
      'the middle of three, deleted in a selection, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        number: 2,
        take: dropSelected,
        through: 2,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-05', 2_000, 3],
        ],
      },
    ],
    [
      'the middle of three, taken off, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        number: 2,
        take: remove,
        through: 2,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, null],
          ['2026-05', 2_000, 3],
        ],
      },
    ],
    [
      'the newest of three, deleted, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        number: 3,
        take: drop,
        through: 3,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, 2],
        ],
      },
    ],
    [
      'the newest of three, taken off, on a card',
      {
        account: 'card',
        paid: [1, 2, 3],
        number: 3,
        take: remove,
        through: 3,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, 2],
          ['2026-05', 2_000, null],
        ],
      },
    ],
    [
      'the newest of three, deleted, on a debit account',
      {
        account: 'debit',
        paid: [1, 2, 3],
        number: 3,
        take: drop,
        ledger: [
          ['2026-03', 2_000, 1],
          ['2026-04', 2_000, 2],
        ],
      },
    ],
    // A debit account's plan waits for its payments to be logged, so one with none yet is not over.
    ['the only one, deleted, on a debit account', { account: 'debit', paid: [1], number: 1, take: drop, ledger: [] }],
    [
      'the only one, deleted in a selection, on a debit account',
      { account: 'debit', paid: [1], number: 1, take: dropSelected, ledger: [] },
    ],
    [
      'the only one, taken off, on a debit account',
      { account: 'debit', paid: [1], number: 1, take: remove, ledger: [['2026-03', 2_000, null]] },
    ],
  ])('is there after this payment: %s', async (_of, { account, paid, number, take, ledger, through = null }) => {
    const { planId, of } = await w.onPlan({ accountId: w.mine[account] }, paid)
    const [before] = w.plans()
    expect((await take(of[number]!.id)).status).toBe(200)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toEqual([{ ...before, id: planId, created_through: through }])
  })

  it.each(WAYS)("%s leaves everyone else's, and the owner's others", async (_way, take) => {
    const { of } = await w.onPlan({}, [1])
    const mine = await w.onPlan({ amountCents: 800 }, [2], 5)
    const theirs = w.sofa({ accountId: w.theirs.card, categoryId: w.theirs.category })
    await w.makePlan(w.planned(theirs), 'their-own-press-of-save', OTHER)
    expect((await take(of[1]!.id)).status).toBe(200)
    expect(w.plans()).toMatchObject([
      { id: mine.planId, owner: OWNER },
      { description: 'Sofa', owner: OTHER },
    ])
  })
})

it.each<[string, Take, number]>([
  ['Remove', (id) => w.edit(id, { planId: null }, OTHER), 404],
  ['Delete', (id) => w.drop(id, OTHER), 200],
  ['Delete in a selection', (id) => w.dropMany([id], OTHER), 200],
])("%s on someone else's payment leaves it and its plan", async (_way, take, status) => {
  const { of } = await w.onPlan({}, [1])
  const before = w.held()
  expect((await take(of[1]!.id)).status).toBe(status)
  expect(w.held()).toEqual(before)
})

it('deletes each plan that a selection leaves with no payment, and only those', async () => {
  const both = await w.onPlan({ amountCents: 3_334 }, [1, 2])
  const single = await w.onPlan({ amountCents: 450, budgetMonth: '2026-05' }, [3], 9)
  const kept = await w.onPlan({ amountCents: 625, budgetMonth: '2026-04' }, [1, 2], 4)
  const debit = await w.onPlan({ amountCents: 70, accountId: w.mine.debit }, [1], 2)
  const taken = [both.of[1]!, both.of[2]!, single.of[3]!, kept.of[1]!, debit.of[1]!].map(({ id }) => id)
  expect(await (await w.dropMany(taken)).json()).toMatchObject({ deleted: 5 })
  expect(w.plans()).toMatchObject([{ id: kept.planId }, { id: debit.planId }])
  expect(await w.ledger()).toEqual([['2026-05', 625, 2]])
})

describe('a payment edited onto a plan', () => {
  it.each<[string, 'card' | 'debit', number]>([
    ['a card, and the plan it empties goes', 'card', 1],
    ['a debit account, and the plan it empties stays', 'debit', 2],
  ])('moves to another one from %s', async (_what, account, plans) => {
    const from = await w.onPlan({ accountId: w.mine[account], budgetMonth: '2026-05', amountCents: 3_334 }, [1], 3)
    const to = await w.onPlan({ budgetMonth: '2026-04' }, [1, 2])
    const { id } = from.of[1]!
    expect((await w.edit(id, { planId: to.planId, installmentIndex: 5 })).status).toBe(200)
    expect(w.plans()).toHaveLength(plans)
    expect(await w.ledger()).toEqual([
      ['2026-04', 2_000, 1],
      ['2026-05', 3_334, 5],
      ['2026-05', 2_000, 2],
    ])
  })

  it.each([1, 3])('keeps the plan when it is saved again there as number %i', async (installmentIndex) => {
    const { planId, of } = await w.onPlan({ budgetMonth: '2026-05' }, [1], 3)
    expect((await w.edit(of[1]!.id, { planId, installmentIndex })).status).toBe(200)
    expect(w.plans()).toMatchObject([{ id: planId }])
    expect(await w.ledger()).toEqual([['2026-05', 2_000, installmentIndex]])
  })

  it.each<[string, object]>([
    ['its name', { description: 'Armchair' }],
    ['its amount', { amountCents: 5 }],
    ['its account, to a debit one', { accountId: 2 }],
  ])('keeps the plan when the edit is of %s alone', async (_what, change) => {
    const { planId, of } = await w.onPlan({ budgetMonth: '2026-05' }, [1], 3)
    expect((await w.edit(of[1]!.id, change)).status).toBe(200)
    expect(w.plans()).toMatchObject([{ id: planId }])
    expect(await w.ledger()).toHaveLength(1)
  })
})

describe('a write that does not go through keeps the plan and the payment', () => {
  it('when the month it moves to has no room', async () => {
    const { of } = await w.onPlan({}, [1])
    sqlite
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
         SELECT ?, '2026-02-03', '2026-02', 'Coffee', ?, ?, 'expense', 100 FROM n`,
      )
      .run(MAX_ROWS_PER_REQUEST, OWNER, w.mine.debit, w.mine.category)
    const before = w.held()
    const refused = await w.edit(of[1]!.id, { planId: null, budgetMonth: '2026-02', date: '2026-02-04' })
    expect(refused.status).toBe(409)
    expect(w.held()).toEqual(before)
  })

  it.each<[string, Take, string]>([
    ['Remove stops at the plan', remove, 'BEFORE DELETE ON installment_plans'],
    ['Remove stops at the payment', remove, 'BEFORE UPDATE ON transactions'],
    ['Delete stops at the plan', drop, 'BEFORE DELETE ON installment_plans'],
    ['Delete stops at the payment', drop, 'BEFORE DELETE ON transactions'],
    ['Delete in a selection stops at the plan', dropSelected, 'BEFORE DELETE ON installment_plans'],
    ['Delete in a selection stops at the payment', dropSelected, 'BEFORE DELETE ON transactions'],
  ])('when %s, and is done when it is sent again', async (_what, take, when) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { of } = await w.onPlan({}, [1])
    const before = w.held()
    sqlite.exec(`CREATE TRIGGER stop ${when} BEGIN SELECT RAISE(ABORT, 'stopped'); END`)
    expect((await take(of[1]!.id)).status).toBe(500)
    expect(w.held()).toEqual(before)
    sqlite.exec('DROP TRIGGER stop')
    expect((await take(of[1]!.id)).status).toBe(200)
    expect(w.plans()).toEqual([])
  })
})

describe('two devices on the only payment at once', () => {
  const renamed: Take = (id) => w.edit(id, { description: 'Armchair' })
  const another: Take = (id) => w.send(id, w.planned(w.sofa(), { seen: 1 }), 'one-press-of-save')
  const OFF: Shown[] = [['2026-05', 2_000, null]]

  it.each<[string, Take[], number[], Shown[], number]>([
    ['Remove and Remove', [remove, remove], [200, 200], OFF, 0],
    ['Remove and Delete', [remove, drop], [200, 200], [], 0],
    ['Delete and Remove', [drop, remove], [200, 404], [], 0],
    ['Delete and Delete', [drop, drop], [200, 200], [], 0],
    ['Delete and Delete in a selection', [drop, dropSelected], [200, 200], [], 0],
    ['Remove and an edit of its name', [remove, renamed], [200, 200], OFF, 0],
    ['an edit of its name and Remove', [renamed, remove], [200, 200], OFF, 0],
    ['Delete and a new plan', [drop, another], [200, 404], [], 0],
    ['Remove and a new plan', [remove, another], [200, 409], OFF, 0],
  ])('%s', async (_what, takes, answers, ledger, plans) => {
    const { of } = await w.onPlan({ budgetMonth: '2026-05' }, [1])
    const statuses: number[] = []
    for (const take of takes) {
      statuses.push((await take(of[1]!.id)).status)
      await w.ledger()
    }
    expect(statuses).toEqual(answers)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })

  it.each<[string, Take[]]>([
    ['Remove twice', [remove, remove]],
    ['Delete twice', [drop, drop]],
    ['Remove and Delete', [remove, drop]],
    ['Remove and a new plan', [remove, another]],
    ['Delete and a new plan', [drop, another]],
  ])('%s, in flight together with a read, leave it once at most and no empty plan', async (_what, takes) => {
    const { of } = await w.onPlan({ budgetMonth: '2026-05' }, [1])
    await Promise.all([...takes.map((take) => take(of[1]!.id)), w.ledger()])
    expect((await w.ledger()).length).toBeLessThanOrEqual(1)
    expect(w.rows().map((row) => row.plan_id)).toEqual(expect.arrayContaining(w.plans().map((plan) => plan.id)))
  })
})
