// @vitest-environment node
/**
 * A payment saved with a new plan, when an answer is late or lost, over the app's own save and requests and the real
 * middleware, routes and SQL. On a card paid monthly, any read of the ledger fills in a plan's due payments.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import type { PlannedPayment } from '#src/domain/data/planForPayment.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { keyed, req } from '#src/data/apiClient.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createTransactionWithIntent, updateTransactionWithIntent } from '#src/ui/components/transactionSaveIntent.ts'
import { pinClock, type Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { PLAN_DAY, createPlanWorld, type PlanWorld, type Shown } from '#functions/_shared/testing/planWorld.ts'
import { aroundSavingBatches, beforeStatement } from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPost as postOne } from './transactions/index'
import { onRequestPost as postPlanOfPayment } from './transactions/[id]/plan'
import { onRequestPost as postPlan } from './installment-plans/index'
import { onRequestDelete as deletePlan } from './installment-plans/[id]'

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
/** As the page itself reads the ledger again once it has made a plan. */
const thenRead: Fate = async (ask) => {
  const response = await ask()
  await w.ledger()
  return response
}

const ROUTES: Record<string, Handler> = {
  'POST /api/expenses/transactions': postOne,
  'POST /api/expenses/transactions/:id/plan': postPlanOfPayment,
  'POST /api/expenses/installment-plans': postPlan,
  'DELETE /api/expenses/installment-plans/:id': deletePlan,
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
  createInstallmentPlan: (
    input,
    key,
  ) => req<InstallmentPlan>(`${BASE}/installment-plans`, keyed(key!, input)),
  createTransaction: (
    input,
    key,
  ) => req<Transaction>(`${BASE}/transactions`, keyed(key!, input)),
  deleteInstallmentPlan: (id) => req(`${BASE}/installment-plans/${id}`, { method: 'DELETE' }),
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
describe.each<[string, Case]>([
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
])('a plan added to a saved payment: %s', (_of, { account, row, asked, amount }) => {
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

  it.each<[string, Fate[]]>([
    ['its answer was lost', [lost]],
    ['it never arrived', [neverSent]],
    ['it never arrived and then its answer was lost', [neverSent, lost]],
    ['its answer was lost twice', [lost, lost]],
  ])('leaves one payment when another device reads before Try again, where %s', async (_what, ends) => {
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

// Two requests, the plan and then the payment. A read between them fills the payment in from the plan's own figures, and
// the payment then takes that row over, since it comes under the key that made the plan.
describe('a new payment saved together with its plan', () => {
  const addBoth = (input: NewTransaction) =>
    createTransactionWithIntent(actions, input, over({ totalCount: 3, splitTotal: true }))
  const FILLED_IN: Shown[] = [['2026-05', 3_333, 1]]
  const OWN: Shown[] = [['2026-05', 3_334, 1]]

  it.each<[string, Fate[], Shown[]]>([
    ['nothing reads in between', [answered, answered], OWN],
    ['the page reads in between, as it does', [thenRead, answered], OWN],
  ])('is there once when %s', async (_what, ends, ledger) => {
    fates = ends
    await addBoth(w.sofa())
    expect(await w.ledger()).toEqual(ledger)
    expect(w.plans()).toHaveLength(1)
  })

  it.each<[string, Fate[], Shown[]]>([
    ['the plan never arrived', [neverSent], []],
    ['the plan’s answer was lost', [lost], FILLED_IN],
    ['the payment never arrived', [thenRead, neverSent], FILLED_IN],
    ['the payment’s answer was lost', [thenRead, lost], OWN],
  ])('is there once at most when the person leaves, and once after Try again, where %s', async (_what, ends, left) => {
    const input = w.sofa()
    fates = ends
    await expect(addBoth(input)).rejects.toThrow(MaybeSavedError)
    expect(await w.ledger()).toEqual(left)
    await addBoth(input)
    expect(await w.ledger()).toEqual(OWN)
    expect(w.plans()).toHaveLength(1)
  })

  it.each<[string, 'card' | 'debit', string, Shown[]]>([
    ['a debit account', 'debit', '2026-05', [['2026-05', 3_334, 1]]],
    ['a card, in a later month', 'card', '2026-08', [['2026-08', 3_334, 1]]],
    [
      'a card, in a past month',
      'card',
      '2026-04',
      [
        ['2026-04', 3_334, 1],
        ['2026-05', 3_333, 2],
      ],
    ],
  ])('is there once with the later ones that are due, on %s', async (_what, account, month, ledger) => {
    fates = [thenRead, answered]
    await addBoth(w.sofa({ accountId: w.mine[account], budgetMonth: month, date: `${month}-04` }))
    expect(await w.ledger()).toEqual(ledger)
  })

  // Where the payment is refused once a read has filled it in, the app takes the plan back and the filled-in one stays,
  // so saving again makes a second. Making the two one request would end it, as it did for a payment already saved.
  const LEFT: Shown[] = [['2026-05', 3_333, null]]
  const nothing = () => undefined
  const readBeforeItsNumberIsChecked = () => {
    beforeStatement(d1, /^SELECT 1 AS ok FROM transactions WHERE owner = \? AND plan_id/, () => w.ledger())
  }
  it.each<[string, Partial<NewTransaction>, () => void, Fate[], string]>([
    ['its flag was deleted elsewhere', { flagId: 999_999 }, nothing, [thenRead], 'Invalid flagId'],
    [
      'a read came while it was being saved',
      {},
      readBeforeItsNumberIsChecked,
      [answered],
      'Installment already recorded for this index',
    ],
  ])('is there twice, still, when it is refused and saved again: %s', async (_what, wrong, first, ends, said) => {
    fates = ends
    first()
    await expect(addBoth(w.sofa(wrong))).rejects.toThrow(said)
    expect(await w.ledger()).toEqual(LEFT)
    expect(w.plans()).toEqual([])
    await addBoth(w.sofa())
    expect(await w.ledger()).toEqual([...OWN, ...LEFT])
  })
})
