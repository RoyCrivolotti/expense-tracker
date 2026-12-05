// @vitest-environment node
/**
 * No write through the API takes a budget month past `MAX_ROWS_PER_REQUEST` rows, because the app reads a month as
 * rows in one request and cannot open a ledger with a month bigger than that. Each guarded route at 4,999, 5,000 and
 * 5,001 rows, and the writes that are never refused: anything that adds nothing to a month, and the installment
 * backfill, which waits for room instead. The month is filled with one INSERT, cancelled and pinned rows among them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthFullMessage, monthOverflowMessage } from '#src/domain/data/monthBound.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, createExpenseWorld, pinClock, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { expense } from '#functions/_shared/testing/seedBodies.ts'
import { seedLedger, type SeededIds } from '#functions/_shared/testing/seedLedger.ts'
import { onRequestPost as postOne } from './transactions/index'
import { onRequestDelete as deleteOne, onRequestPatch as patchOne } from './transactions/[id]'
import { onRequestPatch as patchBulk, onRequestPost as postBulk } from './transactions/bulk'
import { onRequestGet as getMonths } from './transactions/months'
import { onRequestGet as getSummary } from './transactions/summary'
import { onRequestGet as getReference } from './reference'

const MARCH = '2027-03'
const APRIL = '2027-04'
const BOUND = MAX_ROWS_PER_REQUEST

let sqlite: ReturnType<typeof migratedDatabase>
let world: World
let ids: SeededIds

beforeEach(async () => {
  pinClock('2026-10-15')
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  ids = await seedLedger(world)
})

afterEach(() => vi.useRealTimers())

/** Rows of `owner` in `month`, counted from the rows themselves and not from the rollup the guard reads. */
const rowsIn = (
  month: string,
  owner = OWNER,
): number =>
  (
    sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ? AND budget_month = ?').get(owner, month) as {
      n: number
    }
  ).n

/**
 * Brings `month` to `rows` rows with one statement. Every seventh row is cancelled and every eleventh is an investment,
 * which is pinned, because the bound counts every row the month's read returns.
 */
function fill(
  month: string,
  rows: number,
  owner = OWNER,
): void {
  const missing = rows - rowsIn(month, owner)
  if (missing <= 0) return
  sqlite
    .prepare(
      `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?)
       INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents, cancelled)
       SELECT ?, ? || '-10', ?, 'Filler ' || i, ?, ?,
         CASE WHEN i % 11 = 0 THEN 'investment' ELSE 'expense' END, 500, CASE WHEN i % 7 = 0 THEN 1 ELSE 0 END
       FROM r`,
    )
    .run(missing, owner, month, month, ids.debit, ids.groceries)
  expect(rowsIn(month, owner)).toBe(rows)
}

const row = (
  month: string,
  overrides: Record<string, unknown> = {},
) => ({ ...expense(ids.debit, ids.groceries, 'Lunch', `${month}-20`), ...overrides })

async function create(body: unknown): Promise<Response> {
  return world.call(postOne, { method: 'POST', path: '/transactions', body })
}

async function created(month: string): Promise<number> {
  const response = await create(row(month))
  expect(response.status).toBe(201)
  return (await response.json<{ id: number }>()).id
}

async function patch(
  id: number,
  body: unknown,
): Promise<Response> {
  return world.call(patchOne, { method: 'PATCH', path: `/transactions/${id}`, params: { id: String(id) }, body })
}

async function refusal(response: Response): Promise<{ status: number; error: string }> {
  return { status: response.status, error: (await response.json<{ error: string }>()).error }
}

describe('adding one transaction', () => {
  it('fills a month to the bound and refuses the row after, saying which month', async () => {
    fill(MARCH, BOUND - 1)
    expect((await create(row(MARCH))).status).toBe(201)
    expect(rowsIn(MARCH)).toBe(BOUND)

    expect(await refusal(await create(row(MARCH)))).toEqual({ status: 409, error: monthFullMessage(MARCH) })
    expect(rowsIn(MARCH)).toBe(BOUND)
  })

  it('says it in words', () => {
    expect(monthFullMessage(MARCH)).toBe('March 2027 already has 5,000 transactions, the most one month can hold')
    expect(monthOverflowMessage(MARCH)).toBe(
      'This would put more than 5,000 transactions in March 2027, the most one month can hold',
    )
  })

  it('counts the month the row is read under, its budget month, not the month of its date', async () => {
    fill(MARCH, BOUND)
    // Dated in March, read under April: April has room.
    expect((await create(row(MARCH, { budgetMonth: APRIL }))).status).toBe(201)
    // Dated in April, read under March: March is full.
    expect((await create(row(APRIL, { budgetMonth: MARCH }))).status).toBe(409)
  })

  it('lets exactly one of two adds into the last free place land', async () => {
    fill(MARCH, BOUND - 1)
    const statuses = (await Promise.all([create(row(MARCH)), create(row(MARCH))])).map((r) => r.status).sort()
    expect(statuses).toEqual([201, 409])
    expect(rowsIn(MARCH)).toBe(BOUND)
  })

  it('never counts another owner’s rows', async () => {
    fill(MARCH, BOUND, OTHER)
    expect((await create(row(MARCH))).status).toBe(201)
  })

  it('agrees with the read: a full month is still read whole, and the guard reads the same count', async () => {
    fill(MARCH, BOUND)
    const months = await world.call(getMonths, { path: `/transactions/months?from=${MARCH}&to=${MARCH}` })
    expect(months.status).toBe(200)
    expect((await months.json<{ transactions: unknown[] }>()).transactions).toHaveLength(BOUND)
    const rollup = sqlite.prepare('SELECT n FROM ledger_months WHERE owner = ? AND budget_month = ?').get(OWNER, MARCH)
    expect(rollup).toEqual({ n: BOUND })
  })
})

describe('importing', () => {
  const importing = (rows: unknown[]) =>
    world.call(postBulk, { method: 'POST', path: '/transactions/bulk', body: { transactions: rows } })

  it('takes a request that fills the month and refuses one that would pass it, writing nothing', async () => {
    fill(MARCH, BOUND - 2)
    expect((await importing([row(MARCH), row(MARCH)])).status).toBe(201)
    expect(rowsIn(MARCH)).toBe(BOUND)

    fill(APRIL, BOUND - 1)
    const refused = await importing([row(APRIL), row(APRIL)])
    expect(await refusal(refused)).toEqual({ status: 409, error: monthOverflowMessage(APRIL) })
    expect(rowsIn(APRIL)).toBe(BOUND - 1)
  })

  it('takes back the rows it saved when the month fills partway through the request, so a refusal saved nothing', async () => {
    fill(MARCH, BOUND - 3)
    let inserts = 0
    // Another request fills the month after the check, while this one is between its first and second row.
    world.intercept((sql) => {
      if (sql.startsWith('INSERT INTO transactions') && ++inserts === 2) fill(MARCH, BOUND)
    })
    const refused = await importing([row(MARCH, { description: 'Mine' }), row(MARCH, { description: 'Mine' })])
    expect(await refusal(refused)).toEqual({ status: 409, error: monthFullMessage(MARCH) })
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM transactions WHERE description = 'Mine'").get()).toEqual({ n: 0 })
    // The other request filled up to and including this one's first row, which is gone again.
    expect(rowsIn(MARCH)).toBe(BOUND - 1)
  })

  it('refuses the whole request when one of its months has no room, even the rows ahead of it', async () => {
    fill(APRIL, BOUND)
    const refused = await importing([row(MARCH), row(MARCH), row(APRIL)])
    expect(await refusal(refused)).toEqual({ status: 409, error: monthOverflowMessage(APRIL) })
    expect(rowsIn(MARCH)).toBe(0)
  })
})

describe('editing one transaction', () => {
  it('moves a row into a month up to the bound and not past it', async () => {
    const first = await created(APRIL)
    const second = await created(APRIL)
    fill(MARCH, BOUND - 1)
    expect((await patch(first, { budgetMonth: MARCH })).status).toBe(200)
    expect(await refusal(await patch(second, { budgetMonth: MARCH }))).toEqual({
      status: 409,
      error: monthFullMessage(MARCH),
    })
    expect(rowsIn(APRIL)).toBe(1)
  })

  it('still reports a row that is not there as not found', async () => {
    fill(MARCH, BOUND)
    expect((await patch(999_999, { budgetMonth: MARCH })).status).toBe(404)
  })
})

describe('a month already over the bound', () => {
  it('refuses adds but lets every edit that adds nothing to it through', async () => {
    const inMarch = await created(MARCH)
    const leaving = await created(MARCH)
    const doomed = await created(MARCH)
    fill(MARCH, BOUND + 1)

    expect((await create(row(MARCH))).status).toBe(409)
    // The form sends the month with every save; a row already there does not move.
    expect((await patch(inMarch, { amountCents: 999, budgetMonth: MARCH })).status).toBe(200)
    expect((await patch(leaving, { budgetMonth: APRIL })).status).toBe(200)
    const removed = await world.call(deleteOne, {
      method: 'DELETE',
      path: `/transactions/${doomed}`,
      params: { id: String(doomed) },
    })
    expect(removed.status).toBe(200)
    expect(rowsIn(MARCH)).toBe(BOUND - 1)
  })
})

describe('bulk editing', () => {
  const bulk = (body: unknown) => world.call(patchBulk, { method: 'PATCH', path: '/transactions/bulk', body })

  it('moves selected rows into a month up to the bound and refuses the edit that would pass it, writing nothing', async () => {
    const pair = [await created(APRIL), await created(APRIL)]
    fill(MARCH, BOUND - 2)
    expect((await bulk({ ids: pair, patch: { budgetMonth: MARCH } })).status).toBe(200)
    expect(rowsIn(MARCH)).toBe(BOUND)

    const more = [await created(APRIL), await created(APRIL)]
    const refused = await bulk({ ids: more, patch: { budgetMonth: MARCH } })
    expect(await refusal(refused)).toEqual({ status: 409, error: monthOverflowMessage(MARCH) })
    expect(rowsIn(APRIL)).toBe(2)
  })

  it('counts only the rows that move: setting the month they are in already passes, however full it is', async () => {
    const pair = [await created(MARCH), await created(MARCH)]
    fill(MARCH, BOUND + 1)
    expect((await bulk({ ids: pair, patch: { budgetMonth: MARCH, categoryId: ids.travel } })).status).toBe(200)
    // One row in and one already there: one more than the month can take.
    const one = await created(APRIL)
    expect((await bulk({ ids: [pair[0], one], patch: { budgetMonth: MARCH } })).status).toBe(409)
  })

  it('refuses, inside its batch, an edit whose month filled up after it was checked', async () => {
    const pair = [await created(APRIL), await created(APRIL)]
    fill(MARCH, BOUND - 2)
    // Another request fills the month between the check and the batch: the guard is prepared after the check ran.
    world.intercept((sql) => {
      if (sql.startsWith('WITH moving') && sql.includes('abs(')) fill(MARCH, BOUND - 1)
    })
    const refused = await bulk({ ids: pair, patch: { budgetMonth: MARCH } })
    expect(refused.status).toBe(409)
    expect(rowsIn(APRIL)).toBe(2)
    expect(rowsIn(MARCH)).toBe(BOUND - 1)
  })

  it('refuses the same edit made by a filter', async () => {
    fill(MARCH, BOUND - 1)
    for (let i = 0; i < 2; i += 1) {
      expect((await create(row(APRIL, { categoryId: ids.travel }))).status).toBe(201)
    }
    const look = await world.call(getSummary, { path: `/transactions/summary?categoryId=${ids.travel}` })
    const { count, revision } = await look.json<{ count: number; revision: string }>()
    const refused = await bulk({
      filter: { categoryId: ids.travel },
      expectedCount: count,
      expectedRevision: revision,
      patch: { budgetMonth: MARCH },
    })
    expect(await refusal(refused)).toEqual({ status: 409, error: monthOverflowMessage(MARCH) })
    expect(rowsIn(MARCH)).toBe(BOUND - 1)
  })
})

describe('the installment backfill', () => {
  // The seeded plan is on a card that settles later, with its next installment due in November 2026.
  const NOVEMBER = '2026-11'
  const planRows = (): number =>
    (
      sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ? AND plan_id = ?').get(OWNER, ids.plan) as {
        n: number
      }
    ).n

  it('waits for room in a full month without failing the read, and adds the row once there is room', async () => {
    const before = planRows()
    fill(NOVEMBER, BOUND)
    pinClock('2026-11-02')

    expect((await world.call(getReference, { path: '/reference' })).status).toBe(200)
    expect(planRows()).toBe(before)
    expect(rowsIn(NOVEMBER)).toBe(BOUND)

    sqlite
      .prepare(
        "DELETE FROM transactions WHERE id = (SELECT MAX(id) FROM transactions WHERE owner = ? AND description LIKE 'Filler%')",
      )
      .run(OWNER)
    expect((await world.call(getReference, { path: '/reference' })).status).toBe(200)
    expect(planRows()).toBe(before + 1)
    expect(rowsIn(NOVEMBER)).toBe(BOUND)
  })
})
