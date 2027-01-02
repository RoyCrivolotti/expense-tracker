// @vitest-environment node
/**
 * A request that adds payments or a plan and carries a key is saved once however often it is sent, over the real
 * middleware, routes and SQL on SQLite with the real migrations. A browser sends a request again by itself when its
 * connection drops before the answer, so the second sending may come after the first was saved, or while it is still
 * being saved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthFullMessage, monthOverflowMessage } from '#src/domain/data/monthBound.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, createExpenseWorld, type Handler, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { restoreStatements, tablesOfDataset } from '#functions/_shared/restoreSql.ts'
import { aroundSavingBatches, meetBeforeSaving } from '#functions/_shared/testing/savingBatches.ts'
import { onRequestPost as postOne } from './transactions/index'
import { onRequestPost as postBulk } from './transactions/bulk'
import { onRequestPost as postPlan } from './installment-plans/index'

let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let world: World
let ids: Record<string, { account: number; category: number; flag: number; label: number }>

function start(through?: string): void {
  sqlite = migratedDatabase(through)
  d1 = sqliteD1(sqlite, newStats())
  world = createExpenseWorld(sqlite, d1)
  ids = {}
  for (const owner of [OWNER, OTHER]) {
    const add = (sql: string) => Number(sqlite.prepare(sql).run(owner).lastInsertRowid)
    const label = add("INSERT INTO labels (name, color, owner) VALUES ('Trip', '#000000', ?)")
    ids[owner] = {
      label,
      account: add("INSERT INTO accounts (name, kind, settlement, owner) VALUES ('Card', 'credit', 'deferred', ?)"),
      category: add("INSERT INTO categories (name, owner) VALUES ('Food', ?)"),
      flag: add(`INSERT INTO flags (name, color, auto_label_id, owner) VALUES ('Work', '#000000', ${label}, ?)`),
    }
  }
}
beforeEach(() => {
  vi.restoreAllMocks()
  start()
})

let made = 0
const newKey = () => `press-of-add-number-${(made += 1)}`

/** Rows that differ from each other in every field a page fills. */
const rowsFor = (
  owner: string,
  n: number,
  tag = 'Row',
) =>
  Array.from({ length: n }, (_, i) => {
    const month = `2026-0${(i % 9) + 1}`
    return {
      date: `${month}-1${i % 10}`,
      budgetMonth: month,
      description: `${tag} ${i + 1}`,
      accountId: ids[owner]!.account,
      categoryId: ids[owner]!.category,
      type: (['expense', 'income', 'refund', 'investment'] as const)[i % 4]!,
      amountCents: i % 4 === 3 ? -(100 + i) : 100 + i,
      cancelled: i % 5 === 1,
      ...(i % 3 === 0 ? { notes: `Note ${i}` } : {}),
      ...(i % 4 === 0 ? { flagId: ids[owner]!.flag } : {}),
    }
  })
type Row = ReturnType<typeof rowsFor>[number] & { planId?: number; installmentIndex?: number }

const post = (
  handler: Handler,
  path: string,
  body: unknown,
  key: string | undefined,
  email = OWNER,
) =>
  world.call(handler, {
    method: 'POST',
    path,
    body,
    email,
    ...(key === undefined ? {} : { headers: { [REQUEST_KEY_HEADER]: key } }),
  })
const sendOne = (
  row: unknown,
  key?: string,
  email?: string,
) => post(postOne, '/transactions', row, key, email)
const sendAll = (
  transactions: unknown,
  key?: string,
  email?: string,
) => post(postBulk, '/transactions/bulk', { transactions }, key, email)

const names = (owner = OWNER): string[] =>
  (
    sqlite.prepare('SELECT description FROM transactions WHERE owner = ? ORDER BY id').all(owner) as {
      description: string
    }[]
  ).map((row) => row.description)

const keysOf = (table = 'transactions') =>
  sqlite
    .prepare(`SELECT request_key AS k FROM ${table} ORDER BY id`)
    .all()
    .map((row) => row.k)

interface Refusal {
  error: string
  code?: string
  saved?: Transaction[]
}
const rowsIn = async (response: Response) => (await response.json<{ transactions: Transaction[] }>()).transactions
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)
const fill = (
  month: string,
  rows: number,
) =>
  sqlite
    .prepare(
      `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?)
       INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
       SELECT ?, ? || '-10', ?, 'Filler', ?, ?, 'expense', 500 FROM r`,
    )
    .run(rows, OWNER, month, month, ids[OWNER]!.account, ids[OWNER]!.category)
const notFiller = () => names().filter((name) => name !== 'Filler')

describe('payments sent more than once with one key', () => {
  it.each([0, 1, 2, 3, 4])('saves one payment once, sent three times (row %i)', async (i) => {
    const row = rowsFor(OWNER, 5)[i]
    const key = newKey()
    const first = await sendOne(row, key)
    expect(first.status).toBe(201)
    const answer = await first.json()
    for (let again = 0; again < 2; again += 1) {
      const response = await sendOne(row, key)
      expect(response.status).toBe(201)
      expect(await response.json()).toEqual(answer)
    }
    expect(names()).toEqual([`Row ${i + 1}`])
  })

  it.each([
    [1, 2],
    [7, 3],
    [1000, 2],
  ])('saves %i rows once when they are sent %i times, with one answer', async (n, times) => {
    const rows = rowsFor(OWNER, n)
    const key = newKey()
    const first = await sendAll(rows, key)
    expect(first.status).toBe(201)
    const answer = await first.json<{ created: number; transactions: Transaction[] }>()
    expect(answer.created).toBe(n)
    expect(answer.transactions.map((row) => row.description)).toEqual(rows.map((row) => row.description))
    for (let i = 1; i < times; i += 1) expect(await (await sendAll(rows, key)).json()).toEqual(answer)
    expect(names()).toEqual(rows.map((row) => row.description))
  })

  it.each([
    [1, 2],
    [33, 6],
  ])('saves %i rows once when %i sendings arrive together, with one answer for all', async (n, times) => {
    const rows = rowsFor(OWNER, n)
    const key = newKey()
    const waited = meetBeforeSaving(d1, times)
    const responses = await Promise.all(Array.from({ length: times }, () => sendAll(rows, key)))
    expect(waited()).toBe(times)
    expect(responses.map((response) => response.status)).toEqual(responses.map(() => 201))
    const answers = await Promise.all(responses.map((response) => response.json()))
    for (const answer of answers) expect(answer).toEqual(answers[0])
    expect(names()).toEqual(rows.map((row) => row.description))
  })

  it('saves one of two different requests that arrive together with one key, and refuses the other', async () => {
    meetBeforeSaving(d1, 2)
    const [a, b] = rowsFor(OWNER, 2)
    const key = newKey()
    const responses = await Promise.all([sendOne(a, key), sendOne(b, key)])
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409])
    expect(names()).toHaveLength(1)
  })

  it('saves and answers just as with no key, labels and stored columns included', async () => {
    // The database stamps each row by its own clock, to the second, which can tick over between the two savings.
    sqlite.function('datetime', (_now) => '2026-03-02 09:00:00')
    const plain = (rows: Transaction[]) => rows.map(({ id: _id, ...row }) => row)
    const rows = rowsFor(OWNER, 20)
    const keyed = await rowsIn(await sendAll(rows, newKey()))
    const unkeyed = await rowsIn(await sendAll(rows))
    expect(plain(keyed)).toEqual(plain(unkeyed))
    expect(keyed.map((row) => row.labelIds)).toEqual(rows.map((row) => (row.flagId ? [ids[OWNER]!.label] : [])))
    for (const row of rows.slice(0, 5)) {
      const one = await (await sendOne(row, newKey())).json<Transaction>()
      const other = await (await sendOne(row)).json<Transaction>()
      expect(plain([one])).toEqual(plain([other]))
    }
    const columns = (from: number) =>
      sqlite
        .prepare('SELECT * FROM transactions WHERE id >= ? ORDER BY id LIMIT 20')
        .all(from)
        .map(({ id: _id, request_key: _key, ...row }) => row)
    expect(columns(keyed[0]!.id)).toEqual(columns(unkeyed[0]!.id))
  })

  it('labels no row that was there before', async () => {
    const [before] = await rowsIn(await sendAll(rowsFor(OWNER, 1)))
    sqlite.exec('DELETE FROM transaction_labels')
    await sendAll(rowsFor(OWNER, 6), newKey())
    const labelled = sqlite.prepare('SELECT transaction_id AS id FROM transaction_labels ORDER BY 1').all()
    expect(labelled.map((row) => Number(row.id) - before!.id)).toEqual([1, 5])
  })

  it('still knows the request after its row was edited, and gives the row as it is now', async () => {
    const key = newKey()
    const rows = rowsFor(OWNER, 4)
    const saved = await rowsIn(await sendAll(rows, key))
    sqlite.prepare("UPDATE transactions SET description = 'Changed' WHERE id = ?").run(saved[1]!.id)
    sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(saved[2]!.id)
    const again = await rowsIn(await sendAll(rows, key))
    expect(again.map((row) => row.description)).toEqual(['Row 1', 'Changed', 'Row 4'])
    expect(names()).toHaveLength(3)
  })
})

describe('what is not a second sending', () => {
  it('saves the same payment again under a new key, and every time with no key', async () => {
    const [row] = rowsFor(OWNER, 1)
    for (const key of [newKey(), newKey(), undefined, undefined]) expect((await sendOne(row, key)).status).toBe(201)
    for (const key of [newKey(), undefined]) expect((await sendAll([row], key)).status).toBe(201)
    expect(names()).toHaveLength(6)
    expect(keysOf().filter((k) => k === null)).toHaveLength(3)
  })

  it('never takes one person’s key for another’s', async () => {
    const key = newKey()
    const [mine] = rowsFor(OWNER, 1)
    const theirs = rowsFor(OTHER, 3, 'Theirs')
    expect((await sendOne(mine, key)).status).toBe(201)
    // The key has saved something else, for somebody else, which the answer must not even hint at.
    const other = await sendAll(theirs, key, OTHER)
    expect(other.status).toBe(201)
    expect((await rowsIn(other)).map((row) => row.description)).toEqual(['Theirs 1', 'Theirs 2', 'Theirs 3'])
    expect((await rowsIn(await sendAll(theirs, key, OTHER))).map((row) => row.description)).toHaveLength(3)
    expect((await (await sendOne(mine, key)).json<Transaction>()).description).toBe('Row 1')
    expect([names().length, names(OTHER).length]).toEqual([1, 3])
  })

  it('keeps apart two keys of which one starts with the other', async () => {
    const [a, b] = rowsFor(OWNER, 2)
    const key = newKey()
    await sendOne(a, `${key}-and-more`)
    await sendOne(b, key)
    expect(names()).toEqual(['Row 1', 'Row 2'])
  })

  it.each<[string, (row: Row) => Partial<Row>]>([
    ['one cent more', (row) => ({ amountCents: row.amountCents + 1 })],
    ['another date', () => ({ date: '2026-03-28' })],
    ['another month', () => ({ budgetMonth: '2026-04' })],
    ['another name', () => ({ description: 'Different' })],
    ['another account', (row) => ({ accountId: row.accountId + 1 })],
    ['another category', (row) => ({ categoryId: row.categoryId + 1 })],
    ['another type', () => ({ type: 'expense' })],
    ['a cancelled one', () => ({ cancelled: true })],
    ['a note', () => ({ notes: 'New' })],
    ['a flag', () => ({ flagId: ids[OWNER]!.flag })],
    ['a plan', () => ({ planId: 1 })],
  ])('refuses a key that comes again with %s, saves nothing and says what it had saved', async (_what, change) => {
    const row = rowsFor(OWNER, 3)[2]!
    const key = newKey()
    const saved = await (await sendOne(row, key)).json<Transaction>()
    const refused = await sendOne({ ...row, ...change(row) }, key)
    expect(refused.status).toBe(409)
    expect(await refused.json<Refusal>()).toMatchObject({ code: 'saved-differently', saved: [saved] })
    expect(names()).toEqual(['Row 3'])
  })

  it.each<[string, (rows: Row[]) => Row[]]>([
    ['one row fewer', (rows) => rows.slice(0, -1)],
    ['one row more', (rows) => [...rows, rows[0]!]],
    ['another order', (rows) => rows.toReversed()],
    ['its last row changed', (rows) => rows.map((row, i) => (i === 4 ? { ...row, amountCents: 1 } : row))],
  ])('refuses several that come again with %s', async (_what, changed) => {
    const key = newKey()
    const rows = rowsFor(OWNER, 5)
    await sendAll(rows, key)
    const refused = await sendAll(changed(rows), key)
    expect(refused.status).toBe(409)
    expect((await refused.json<Refusal>()).saved).toHaveLength(5)
    expect(names()).toEqual(rows.map((row) => row.description))
  })

  it.each(['', 'short', 'a'.repeat(65), 'has a space in it', 'has:a:colon:in:it'])(
    'refuses %j as a key and saves nothing',
    async (key) => {
      const [row] = rowsFor(OWNER, 1)
      const plan = post(postPlan, '/installment-plans', planFor(OWNER), key)
      expect((await Promise.all([sendOne(row, key), sendAll([row], key), plan])).map((r) => r.status)).toEqual([
        400, 400, 400,
      ])
      expect(names()).toEqual([])
    },
  )
})

describe('when the first sending was not saved', () => {
  it('saves none of a request that fails at any row, and each once when it is sent again', async () => {
    quiet()
    const rows = rowsFor(OWNER, 20)
    for (const at of [1, 11, 20]) {
      const key = newKey()
      sqlite.exec(
        `CREATE TRIGGER stop BEFORE INSERT ON transactions WHEN NEW.description = 'Row ${at}' BEGIN SELECT RAISE(ABORT, 'stopped'); END`,
      )
      const before = names().length
      expect((await sendAll(rows, key)).status).toBe(500)
      expect(names()).toHaveLength(before)
      sqlite.exec('DROP TRIGGER stop')
      expect((await sendAll(rows, key)).status).toBe(201)
      expect((await sendAll(rows, key)).status).toBe(201)
      expect(names()).toHaveLength(before + 20)
    }
  })

  it.each(['accountId', 'categoryId', 'flagId'] as const)(
    'refuses another person’s %s, saves nothing, and does not use the key up',
    async (field) => {
      const kind = ({ accountId: 'account', categoryId: 'category', flagId: 'flag' } as const)[field]
      const rows = rowsFor(OWNER, 3)
      const key = newKey()
      const wrong = { ...rows[1]!, [field]: ids[OTHER]![kind] }
      expect((await sendAll([rows[0], wrong], key)).status).toBe(400)
      expect((await sendOne(wrong, key)).status).toBe(400)
      expect(names()).toEqual([])
      expect((await sendOne(rows[1], key)).status).toBe(201)
    },
  )

  it('names the month that has no room, whether the check or the batch finds it', async () => {
    fill('2026-03', MAX_ROWS_PER_REQUEST - 2)
    // 27 rows put three in March, where there is room for two.
    const refused = await sendAll(rowsFor(OWNER, 27), newKey())
    expect([refused.status, (await refused.json<Refusal>()).error]).toEqual([409, monthOverflowMessage('2026-03')])

    let late = 2
    aroundSavingBatches(d1, (run) => {
      // Another device fills the month after the check.
      if (late > 0) fill('2026-03', late)
      late = 0
      return run()
    })
    const [, , march] = rowsFor(OWNER, 3)
    const two = await sendAll([march, march], newKey())
    expect([two.status, (await two.json<Refusal>()).error]).toEqual([409, monthOverflowMessage('2026-03')])
    const one = await sendOne(march, newKey())
    expect([one.status, (await one.json<Refusal>()).error]).toEqual([409, monthFullMessage('2026-03')])
    expect(notFiller()).toEqual([])
  })
})

describe('when the first sending was saved and something then goes wrong', () => {
  it('does not say that a month is full when the row that fills it is its own', async () => {
    fill('2026-01', MAX_ROWS_PER_REQUEST - 1)
    const [row] = rowsFor(OWNER, 1)
    const key = newKey()
    meetBeforeSaving(d1, 2)
    const responses = await Promise.all([sendOne(row, key), sendOne(row, key)])
    expect(responses.map((response) => response.status)).toEqual([201, 201])
    expect((await sendOne(row, key)).status).toBe(201)
    expect(notFiller()).toEqual(['Row 1'])
  })

  it('answers with the rows when the database saved them and its answer was lost', async () => {
    aroundSavingBatches(d1, async (run) => {
      await run()
      throw new Error('D1_ERROR: Network connection lost.')
    })
    const response = await sendAll(rowsFor(OWNER, 30), newKey())
    expect(response.status).toBe(201)
    expect(await rowsIn(response)).toHaveLength(30)
    expect(names()).toHaveLength(30)
  })
})

const planFor = (owner: string) => ({
  description: 'Laptop',
  totalCount: 3,
  amountCents: 4_321,
  accountId: ids[owner]!.account,
  categoryId: ids[owner]!.category,
  type: 'expense',
  anchorBudgetMonth: '2026-02',
  startInstallmentIndex: 2,
  dueDayOfMonth: 17,
  active: true,
})
const sendPlan = (
  plan: unknown,
  key?: string,
  email?: string,
) => post(postPlan, '/installment-plans', plan, key, email)
const plans = () => sqlite.prepare('SELECT * FROM installment_plans ORDER BY id').all()

describe('an instalment plan', () => {
  it('is saved once with one answer, the same as with no key', async () => {
    const key = newKey()
    const answers: InstallmentPlan[] = []
    for (const k of [key, key, undefined]) {
      const response = await sendPlan(planFor(OWNER), k)
      expect(response.status).toBe(201)
      answers.push(await response.json())
    }
    expect(answers[1]).toEqual(answers[0])
    expect({ ...answers[2], id: answers[0]!.id }).toEqual(answers[0])
    expect(plans()).toHaveLength(2)
  })

  it('is saved once when two sendings arrive together', async () => {
    meetBeforeSaving(d1, 2)
    const key = newKey()
    const responses = await Promise.all([sendPlan(planFor(OWNER), key), sendPlan(planFor(OWNER), key)])
    const [a, b] = await Promise.all(responses.map((response) => response.json()))
    expect(a).toEqual(b)
    expect(plans()).toHaveLength(1)
  })

  it.each([
    { description: 'Phone' },
    { totalCount: 4 },
    { amountCents: 4_322 },
    { type: 'refund' },
    { anchorBudgetMonth: '2026-03' },
    { startInstallmentIndex: 1 },
    { dueDayOfMonth: 18 },
    { dueDayOfMonth: null },
    { active: false },
  ])('is refused when the key comes again with %j, with the plan it had saved', async (change) => {
    const key = newKey()
    const saved = await (await sendPlan(planFor(OWNER), key)).json()
    const refused = await sendPlan({ ...planFor(OWNER), ...change }, key)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'saved-differently', saved })
    expect(plans()).toHaveLength(1)
  })

  it('is another person’s own under the same key, and refuses their account', async () => {
    const key = newKey()
    await sendPlan(planFor(OWNER), key)
    expect((await sendPlan(planFor(OWNER), key, OTHER)).status).toBe(400)
    expect((await sendPlan(planFor(OTHER), key, OTHER)).status).toBe(201)
    expect(plans().map((row) => row.owner)).toEqual([OWNER, OTHER])
  })
})

describe('an instalment', () => {
  const instalment = async (
    startInstallmentIndex: number,
    over: Partial<Row> = {},
  ) => {
    const plan = await (await sendPlan({ ...planFor(OWNER), startInstallmentIndex })).json<InstallmentPlan>()
    return { plan, row: { ...rowsFor(OWNER, 1)[0]!, planId: plan.id, ...over } }
  }

  it.each([undefined, 2])('is saved once and keeps its number, sent as %s', async (installmentIndex) => {
    const { row } = await instalment(2, installmentIndex === undefined ? {} : { installmentIndex })
    const key = newKey()
    const answers = []
    for (let i = 0; i < 3; i += 1) answers.push(await (await sendOne(row, key)).json<Transaction>())
    expect(answers.map((a) => a.installmentIndex)).toEqual([2, 2, 2])
    expect(names()).toEqual(['Row 1'])
    // Another payment of the plan is the next one.
    expect(await (await sendOne({ ...row, installmentIndex: undefined }, newKey())).json()).toMatchObject({
      installmentIndex: 3,
    })
  })

  it('is saved once when two sendings that both took the number arrive together', async () => {
    const { row } = await instalment(1)
    meetBeforeSaving(d1, 2)
    const key = newKey()
    const responses = await Promise.all([sendOne(row, key), sendOne(row, key)])
    expect(responses.map((response) => response.status)).toEqual([201, 201])
    expect(names()).toEqual(['Row 1'])
  })

  it('that is the last one completes the plan, on the second sending when the first did not come that far', async () => {
    quiet()
    const { plan, row } = await instalment(3)
    const active = () => plans().find((p) => p.id === plan.id)!.active
    const key = newKey()
    world.intercept((sql) => {
      if (sql.startsWith('UPDATE installment_plans')) throw new Error('stopped')
    })
    expect((await sendOne(row, key)).status).toBe(500)
    expect([names(), active()]).toEqual([['Row 1'], 1])
    world.intercept(() => undefined)
    expect((await sendOne(row, key)).status).toBe(201)
    expect([names(), active()]).toEqual([['Row 1'], 0])
  })

  it('takes the row the server filled in for it when the plan is of the same press, and only then', async () => {
    const key = newKey()
    const plan = await (await sendPlan({ ...planFor(OWNER), startInstallmentIndex: 1 }, key)).json<InstallmentPlan>()
    // What a page reads right after it made the plan fills in the payments that are due.
    const due = (await world.dataset()).transactions
    expect(due.map((row) => row.installmentIndex).sort()).toEqual([1, 2, 3])
    const row = {
      ...rowsFor(OWNER, 1, 'Mine')[0]!,
      date: '2026-02-09',
      budgetMonth: '2026-02',
      amountCents: 4_323,
      planId: plan.id,
      installmentIndex: 1,
    }
    const filledIn = due.find((t) => t.installmentIndex === 1)!
    expect((await sendOne(row, newKey())).status).toBe(400)
    expect((await sendOne(row)).status).toBe(400)
    for (let i = 0; i < 2; i += 1) {
      const response = await sendOne(row, key)
      expect(response.status).toBe(201)
      expect(await response.json()).toMatchObject({ ...row, id: filledIn.id, labelIds: [ids[OWNER]!.label] })
    }
    expect((await world.dataset()).transactions).toHaveLength(3)
    expect((await sendOne({ ...row, amountCents: 1 }, key)).status).toBe(409)
  })

  it('is refused among several under one key, since a batch cannot number it', async () => {
    const { row } = await instalment(1)
    expect((await sendAll([rowsFor(OWNER, 1)[0], row], newKey())).status).toBe(400)
    expect(names()).toEqual([])
  })
})

describe('a database without the migration', () => {
  it('saves as if no key had been sent, and says so in the log', async () => {
    start('0055')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const [row] = rowsFor(OWNER, 1)
    const key = newKey()
    for (const response of [
      await sendOne(row, key),
      await sendOne(row, key),
      await sendOne(row),
      await sendAll(rowsFor(OWNER, 3), key),
      await sendPlan(planFor(OWNER), key),
      await sendPlan(planFor(OWNER)),
    ])
      expect(response.status).toBe(201)
    expect(names()).toHaveLength(6)
    expect(plans()).toHaveLength(2)
    expect(warned.mock.calls.join()).toContain('0056_request_key')
  })
})

describe('the stored key', () => {
  it('is found by its own index, in both tables', () => {
    for (const [table, index] of [
      ['transactions', 'idx_txn_request_key'],
      ['installment_plans', 'idx_plan_request_key'],
    ]) {
      const plan = sqlite
        .prepare(
          `EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE owner = ? AND request_key >= ? AND request_key < ? ORDER BY id`,
        )
        .all('a', 'b', 'c')
      expect(plan.map((row) => row.detail).join()).toContain(
        `INDEX ${index} (owner=? AND request_key>? AND request_key<?)`,
      )
    }
  })

  it('holds the key, a hash and the row’s place, and is in no answer', async () => {
    const key = newKey()
    const response = await sendAll(rowsFor(OWNER, 2), key)
    expect(await response.text()).not.toContain(key)
    for (const [i, k] of keysOf().entries()) expect(k).toMatch(new RegExp(`^${key}:[0-9a-f]{32}:${i}$`))

    await sendPlan(planFor(OWNER), key)
    // Nor in what a backup and an export read, which a restore puts back without it.
    const dataset = await world.dataset()
    expect(JSON.stringify(dataset)).not.toContain(key)
    const restored = migratedDatabase()
    for (const sql of restoreStatements(OWNER, tablesOfDataset(dataset))) restored.exec(sql)
    for (const table of ['transactions', 'installment_plans']) {
      const back = restored.prepare(`SELECT request_key AS k FROM ${table}`).all()
      expect([...new Set(back.map((row) => row.k))]).toEqual([null])
    }
  })
})
