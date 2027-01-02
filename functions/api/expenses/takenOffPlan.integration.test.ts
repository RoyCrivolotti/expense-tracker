// @vitest-environment node
/**
 * A payment taken off a plan that goes on, over the real middleware, routes and SQL. It is there once in the months that
 * follow, on its own or on the plan it went to, and the plan it left creates the ones after it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OWNER, pinClock } from '#functions/_shared/testing/expenseWorld.ts'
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

type Plan = Awaited<ReturnType<PlanWorld['onPlan']>>
type Take = (
  from: Plan,
  number: number,
  to: Plan,
) => Promise<Response>
const remove: Take = (
  { of },
  number,
) => w.edit(of[number]!.id, { planId: null })
/** The other plan is of a debit account from December, so nothing is created on it. */
const change: Take = (
  { of },
  number,
  to,
) => w.edit(of[number]!.id, { planId: to.planId, installmentIndex: 9 })
const replan: Take = (
  from,
  number,
) => {
  const { id, row } = from.of[number]!
  const asked = w.planned(row, { count: 9, at: 9, now: 2_000, each: 2_000, seen: from.planId })
  return w.send(id, asked, 'a-press-of-save-of-a-plan')
}

interface Way {
  take: Take
  status: number
  /** The number the payment has afterwards, null on no plan. */
  then: number | null
}
const WAYS: [string, Way][] = [
  ['Remove', { take: remove, status: 200, then: null }],
  ['Change plan', { take: change, status: 200, then: 9 }],
  ['New plan', { take: replan, status: 201, then: 9 }],
]

describe.each(WAYS)('%s, in May, from a plan of five from March', (_way, { take, status, then }) => {
  it.each<[string, 'card' | 'debit', number, number | null, [may: number[], june: number[], july: number[]]]>([
    [
      'the first, on a card',
      'card',
      1,
      1,
      [
        [2, 3],
        [2, 3, 4],
        [2, 3, 4, 5],
      ],
    ],
    [
      'the middle one, on a card',
      'card',
      2,
      2,
      [
        [1, 3],
        [1, 3, 4],
        [1, 3, 4, 5],
      ],
    ],
    [
      'the newest, on a card',
      'card',
      3,
      3,
      [
        [1, 2],
        [1, 2, 4],
        [1, 2, 4, 5],
      ],
    ],
    [
      'the first, on a debit account',
      'debit',
      1,
      null,
      [
        [2, 3],
        [2, 3],
        [2, 3],
      ],
    ],
    [
      'the newest, on a debit account',
      'debit',
      3,
      null,
      [
        [1, 2],
        [1, 2],
        [1, 2],
      ],
    ],
  ])('leaves the payment there once: %s', async (_which, account, number, through, left) => {
    const to = await w.onPlan({ accountId: w.mine.debit, budgetMonth: '2026-12', amountCents: 900 }, [1], 9)
    const from = await w.onPlan({ accountId: w.mine[account] }, [1, 2, 3])
    expect((await take(from, number, to)).status).toBe(status)
    expect(w.plans().find((plan) => plan.id === from.planId)).toMatchObject({ active: 1, created_through: through })

    const shown: Shown[][] = []
    for (const day of [PLAN_DAY, PLAN_DAY, '2026-06-20', '2026-07-20']) {
      pinClock(day)
      shown.push(await w.ledger())
    }
    const month = (n: number) => `2026-0${n + 2}`
    const [may, june, july] = left
    const withIt = (numbers: number[]): Shown[] => [
      ...numbers.map((n): Shown => [month(n), 2_000, n]),
      [month(number), 2_000, then],
      ['2026-12', 900, 1],
    ]
    const inOrder = (ledger: Shown[]) => ledger.map((row) => row.join(' ')).sort()
    expect(shown.map(inOrder)).toEqual([may, may, june, july].map((numbers) => inOrder(withIt(numbers))))
  })
})

it('puts a payment back on its plan under its old number', async () => {
  const { planId, of } = await w.onPlan({}, [1, 2, 3])
  const before = await w.ledger()
  await w.edit(of[3]!.id, { planId: null })
  expect((await w.edit(of[3]!.id, { planId, installmentIndex: 3 })).status).toBe(200)
  expect(await w.ledger()).toEqual(before)
})

it.each([
  ['a later number', 3, 5, [1, 2, 5]],
  ['its own number', 3, 3, [1, 2, 3]],
])('keeps no number when the payment is saved on the same plan under %s', async (_what, from, to, left) => {
  const { planId, of } = await w.onPlan({}, [1, 2, 3])
  expect((await w.edit(of[from]!.id, { planId, installmentIndex: to })).status).toBe(200)
  expect(w.plans()).toMatchObject([{ id: planId, created_through: null }])
  expect((await w.ledger()).map(([, , number]) => number)).toEqual(left)
})

it('keeps no number when the edit is refused, as the month it moves to has no room', async () => {
  const { of } = await w.onPlan({}, [1, 2, 3])
  sqlite
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
       SELECT ?, '2026-02-03', '2026-02', 'Coffee', ?, ?, 'expense', 100 FROM n`,
    )
    .run(MAX_ROWS_PER_REQUEST, OWNER, w.mine.debit, w.mine.category)
  const before = w.held()
  const moved = { planId: null, budgetMonth: '2026-02', date: '2026-02-04' }
  expect((await w.edit(of[3]!.id, moved)).ok).toBe(false)
  expect(w.held()).toEqual(before)
})

it.each<[string, Take]>([
  ['Remove', remove],
  ['New plan', replan],
])('%s is refused, and nothing changes, on a database without the column', async (_way, take) => {
  const from = await w.onPlan({}, [1, 2, 3])
  sqlite.exec('ALTER TABLE installment_plans DROP COLUMN created_through')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const before = w.held()
  expect((await take(from, 3, from)).status).toBe(500)
  expect(w.held()).toEqual(before)
})
