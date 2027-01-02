// @vitest-environment node
/**
 * A payment saved with a new plan, when an answer is late or lost, over the app's own save and requests and the real
 * middleware, routes and SQL. On a card paid monthly, any read of the ledger fills in a plan's due payments.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import type { PlannedPayment, SavedWithPlan } from '#src/domain/data/planForPayment.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import type { Transaction } from '#src/domain/types.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { keyed, req } from '#src/data/apiClient.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createTransactionWithIntent, updateTransactionWithIntent } from '#src/ui/components/transactionSaveIntent.ts'
import { pinClock, type Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import { aroundSavingBatches } from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPost as postPlanOfPayment } from './transactions/[id]/plan'
import { onRequestPost as postWithPlan } from './transactions/with-plan'

let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let w: PlanWorld

/** What becomes of one request, given what sends it to the server. */
type Fate = (ask: () => Promise<Response>) => Promise<Response>
const answered: Fate = (ask) => ask()
const neverSent: Fate = () => Promise.reject(new TypeError('Load failed'))
const lost: Fate = async (ask) => {
  await ask()
  throw new TypeError('Load failed')
}
const ROUTES: Record<string, Handler> = {
  'POST /api/expenses/transactions/with-plan': postWithPlan,
  'POST /api/expenses/transactions/:id/plan': postPlanOfPayment,
}

let fates: Fate[]
let keys: (string | null)[]
beforeEach(() => {
  pinClock(PLAN_DAY)
  sqlite = migratedDatabase()
  d1 = sqliteD1(sqlite, newStats())
  w = createPlanWorld(sqlite, d1)
  fates = []
  keys = []
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init.headers))
    keys.push(headers[REQUEST_KEY_HEADER.toLowerCase()] ?? null)
    const handler = ROUTES[`${init.method} ${path.replace(/\d+/, ':id')}`]!
    const params = { id: String(/\d+/.exec(path)) }
    const body = JSON.parse(String(init.body ?? null)) as unknown
    const fate = fates.shift() ?? answered
    return fate(() => w.world.call(handler, { method: init.method!, params, body, headers }))
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const BASE = '/api/expenses'
/** The app's requests without the repeats it makes by itself, so that each row below says what every sending came to. */
const actions = makeActions({
  addPlanToTransaction: (
    id,
    input,
    key,
  ) => req<PlannedPayment>(`${BASE}/transactions/${id}/plan`, keyed(key!, input)),
  createTransactionWithPlan: (
    input,
    key,
  ) => req<SavedWithPlan>(`${BASE}/transactions/with-plan`, keyed(key!, input)),
})

interface New {
  totalCount: number
  splitTotal: boolean
  seenPlanId?: number
}
const over = (asked: New) => ({ kind: 'new' as const, installmentIndex: 1, ...asked })
const addPlan = (
  id: number,
  input: NewTransaction,
  asked: New,
) => updateTransactionWithIntent(actions, id, input, over(asked))

interface Case {
  account: 'card' | 'debit'
  row: Partial<Transaction>
  asked: New
  amount: number
}
const CASES: [string, Case][] = [
  [
    'the whole amount over 3',
    { account: 'card', row: {}, asked: { totalCount: 3, splitTotal: false }, amount: 10_000 },
  ],
  ['split over 1', { account: 'card', row: {}, asked: { totalCount: 1, splitTotal: true }, amount: 10_000 }],
  ['split over 2', { account: 'card', row: {}, asked: { totalCount: 2, splitTotal: true }, amount: 5_000 }],
  ['split over 3', { account: 'card', row: {}, asked: { totalCount: 3, splitTotal: true }, amount: 3_334 }],
  [
    'a refund split over 12',
    { account: 'card', row: { type: 'refund' }, asked: { totalCount: 12, splitTotal: true }, amount: 837 },
  ],
  [
    'split over 3, on a debit account',
    { account: 'debit', row: {}, asked: { totalCount: 3, splitTotal: true }, amount: 3_334 },
  ],
  [
    'money out of an investment, split over 3',
    {
      account: 'debit',
      row: { type: 'investment', amountCents: -10_000 },
      asked: { totalCount: 3, splitTotal: true },
      amount: -3_334,
    },
  ],
]
/** How every sending of a press but the last one ends. */
const ENDS: [string, Fate[]][] = [
  ['its answer was lost', [lost]],
  ['it never arrived', [neverSent]],
  ['it never arrived and then its answer was lost', [neverSent, lost]],
  ['its answer was lost twice', [lost, lost]],
]

describe.each(CASES)('a plan added to a saved payment: %s', (_of, { account, row, asked, amount }) => {
  const input = (): NewTransaction => w.sofa({ accountId: w.mine[account], ...row })
  const planned: Shown[] = [['2026-05', amount, 1]]

  it('leaves one payment when it is saved, unanswered, and the person leaves', async () => {
    const { id } = await w.save(input())
    fates = [lost]
    await expect(addPlan(id, input(), asked)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual(planned)
  })

  it('changes nothing when it never arrived and the person leaves', async () => {
    const { id } = await w.save(input())
    fates = [neverSent]
    await expect(addPlan(id, input(), asked)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual([['2026-05', input().amountCents, null]])
    expect(w.plans()).toEqual([])
  })

  it.each(ENDS)('leaves one payment when another device reads before Try again, where %s', async (_what, ends) => {
    const pressed = input()
    const { id } = await w.save(pressed)
    fates = [...ends]
    for (let i = 0; i < ends.length; i += 1) {
      await expect(addPlan(id, pressed, asked)).rejects.toThrow(MaybeSavedError)
      await w.ledger()
    }
    await addPlan(id, pressed, asked)
    expect(keys).toEqual(new Array(ends.length + 1).fill(keys[0]))
    expect(await w.ledger()).toEqual(planned)
    expect(w.plans()).toHaveLength(1)
  })

  it('leaves one payment when another device reads right before and after it is saved', async () => {
    const { id } = await w.save(input())
    let reads = 0
    aroundSavingBatches(d1, async (run) => {
      await w.ledger()
      const results = await run()
      await w.ledger()
      reads += 2
      return results
    })
    await addPlan(id, input(), asked)
    expect([reads, keys.length]).toEqual([2, 1])
    expect(await w.ledger()).toEqual(planned)
  })
})

it.each<[string, New, Shown[]]>([
  [
    'the whole amount over 12',
    { totalCount: 12, splitTotal: false },
    [
      ['2026-03', 10_000, 1],
      ['2026-04', 10_000, 2],
      ['2026-05', 10_000, 3],
    ],
  ],
  [
    'split over 3',
    { totalCount: 3, splitTotal: true },
    [
      ['2026-03', 3_334, 1],
      ['2026-04', 3_333, 2],
      ['2026-05', 3_333, 3],
    ],
  ],
  [
    'split over 2',
    { totalCount: 2, splitTotal: true },
    [
      ['2026-03', 5_000, 1],
      ['2026-04', 5_000, 2],
    ],
  ],
])('fills in the later payments of a plan from a past month, and this one once: %s', async (_of, asked, ledger) => {
  const march = w.sofa({ date: '2026-03-04', budgetMonth: '2026-03' })
  const { id } = await w.save(march)
  fates = [lost]
  await expect(addPlan(id, march, asked)).rejects.toThrow(MaybeSavedError)
  expect(await w.ledger()).toEqual(ledger)
})

describe('a payment that got a plan the page does not show', () => {
  const THREE = { totalCount: 3, splitTotal: true }
  const ONCE: Shown[] = [['2026-05', 3_334, 1]]

  it('is not put on a second one where its answer was lost and the person adds the plan again', async () => {
    const { id } = await w.save()
    fates = [lost]
    await expect(addPlan(id, w.sofa(), THREE)).rejects.toThrow(MaybeSavedError)
    await expect(addPlan(id, w.sofa(), THREE)).rejects.toThrow('Nothing was changed')
    expect(new Set(keys).size).toBe(2)
    expect(await w.ledger()).toEqual(ONCE)
    expect(w.plans()).toHaveLength(1)
  })

  it('is not put on a second one where another page had put it on one', async () => {
    const { id } = await w.save()
    await addPlan(id, w.sofa(), THREE)
    await expect(addPlan(id, w.sofa(), { totalCount: 5, splitTotal: true })).rejects.toThrow('Nothing was changed')
    expect(await w.ledger()).toEqual(ONCE)
    expect(w.plans()).toHaveLength(1)
  })

  it('moves to another plan once the page shows the one it is on, also when that answer is lost', async () => {
    const { id } = await w.save()
    await addPlan(id, w.sofa(), THREE)
    const seenPlanId = Number(w.plans()[0]!.id)
    const doubled = w.sofa({ amountCents: 20_000 })
    const larger = { totalCount: 6, splitTotal: true, seenPlanId }
    fates = [lost]
    await expect(addPlan(id, doubled, larger)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual([['2026-05', 3_335, 1]])
    await addPlan(id, doubled, larger)
    expect(await w.ledger()).toEqual([['2026-05', 3_335, 1]])
    expect(w.plans()).toHaveLength(1)
  })
})

it('leaves no plan behind a refusal, said again when it is sent again', async () => {
  const { id } = await w.save()
  const wrong = w.sofa({ categoryId: 999_999 })
  const asked = { totalCount: 3, splitTotal: true }
  await expect(addPlan(id, wrong, asked)).rejects.toThrow('Invalid categoryId')
  await expect(addPlan(id, wrong, asked)).rejects.toThrow('Invalid categoryId')
  expect(new Set(keys).size).toBe(2)
  expect(w.plans()).toEqual([])
  expect(await w.ledger()).toEqual([['2026-05', 10_000, null]])
})

const addWithPlan = (
  input: NewTransaction,
  asked: New,
) => createTransactionWithIntent(actions, input, over(asked))

describe.each(CASES)('a new payment added with its plan: %s', (_of, { account, row, asked, amount }) => {
  const input = (wrong: Partial<NewTransaction> = {}): NewTransaction => ({
    ...w.sofa({ accountId: w.mine[account], ...row }),
    ...wrong,
  })
  const planned: Shown[] = [['2026-05', amount, 1]]

  it('is one request, and one payment', async () => {
    expect(await addWithPlan(input(), asked)).toMatchObject({ amountCents: amount, installmentIndex: 1 })
    expect(keys).toHaveLength(1)
    expect(await w.ledger()).toEqual(planned)
  })

  it.each<[string, Fate, Shown[], number]>([
    ['its answer was lost', lost, planned, 1],
    ['it never arrived', neverSent, [], 0],
  ])('is there whole or not at all when the person leaves, where %s', async (_what, end, ledger, plans) => {
    fates = [end]
    await expect(addWithPlan(input(), asked)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(plans)
  })

  it.each(ENDS)('is there once when another device reads before Try again, where %s', async (_what, ends) => {
    const pressed = input()
    fates = [...ends]
    for (let i = 0; i < ends.length; i += 1) {
      await expect(addWithPlan(pressed, asked)).rejects.toThrow(MaybeSavedError)
      await w.ledger()
    }
    await addWithPlan(pressed, asked)
    expect(keys).toEqual(new Array(ends.length + 1).fill(keys[0]))
    expect(await w.ledger()).toEqual(planned)
    expect(w.plans()).toHaveLength(1)
  })

  /** The same press again for each of `ends`. What each comes to is for the tables above. */
  const pressFor = async (
    input: NewTransaction,
    ends: Fate[],
  ) => {
    fates = [...ends]
    for (let i = 0; i < ends.length; i += 1) await addWithPlan(input, asked).catch(() => undefined)
  }

  it.each<[string, Fate[]]>([
    ['the person left', []],
    ['Try again was answered', [answered]],
    ['Try again got no answer, and then one', [lost, answered]],
  ])('is there once when the request arrives late, after %s', async (_what, again) => {
    let arrive = () => Promise.resolve(new Response())
    const late: Fate = (ask) => {
      arrive = ask
      return Promise.reject(new TypeError('Load failed'))
    }
    await pressFor(input(), [late, ...again])
    await w.ledger()
    expect((await arrive()).status).toBe(201)
    expect(keys).toEqual(new Array(again.length + 1).fill(keys[0]))
    expect(await w.ledger()).toEqual(planned)
    expect(w.plans()).toHaveLength(1)
  })

  // Two requests left a loose copy behind each refusal, which the server had filled in from the plan alone.
  it.each<[string, number, Fate[]]>([
    ['once', 1, [answered]],
    ['twice', 2, [answered]],
    ['once, and its next answer is lost', 1, [lost, answered]],
  ])('is there once when it is refused %s, for a flag deleted elsewhere', async (_what, refused, ends) => {
    for (let i = 0; i < refused; i += 1) {
      await expect(addWithPlan(input({ flagId: 999_999 }), asked)).rejects.toThrow('Invalid flagId')
      expect([await w.ledger(), w.plans()]).toEqual([[], []])
    }
    await pressFor(input(), ends)
    expect(await w.ledger()).toEqual(planned)
    expect(w.plans()).toHaveLength(1)
  })

  it('is there once when another device reads right before and after it is saved, and it is added again', async () => {
    let reads = 0
    aroundSavingBatches(d1, async (run) => {
      await w.ledger()
      const results = await run()
      await w.ledger()
      reads += 2
      return results
    })
    await pressFor(input(), [lost, answered])
    expect([reads, keys.length]).toEqual([2, 2])
    expect(await w.ledger()).toEqual(planned)
  })
})

it.each<[string, New, Shown[]]>([
  [
    'the whole amount over 12',
    { totalCount: 12, splitTotal: false },
    [
      ['2026-03', 10_000, 1],
      ['2026-04', 10_000, 2],
      ['2026-05', 10_000, 3],
    ],
  ],
  [
    'split over 2',
    { totalCount: 2, splitTotal: true },
    [
      ['2026-03', 5_000, 1],
      ['2026-04', 5_000, 2],
    ],
  ],
])(
  'a new payment from a past month is there once with the later ones, also when its answer is lost: %s',
  async (_of, asked, ledger) => {
    const march = w.sofa({ date: '2026-03-04', budgetMonth: '2026-03' })
    fates = [lost]
    await expect(addWithPlan(march, asked)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual(ledger)
    await addWithPlan(march, asked)
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(1)
  },
)

// What the form says on the way out: it may be saved, so look in Transactions first. Another press is another purchase.
it('a new payment whose answer was lost is a second one when the person leaves and adds it again by hand', async () => {
  const asked = { totalCount: 3, splitTotal: true }
  fates = [lost]
  await expect(addWithPlan(w.sofa(), asked)).rejects.toThrow(MaybeSavedError)
  await addWithPlan(w.sofa(), asked)
  expect(new Set(keys).size).toBe(2)
  expect(await w.ledger()).toEqual([
    ['2026-05', 3_334, 1],
    ['2026-05', 3_334, 1],
  ])
  expect(w.plans()).toHaveLength(2)
})
