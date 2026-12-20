// @vitest-environment node
/**
 * A bulk create that carries a key is saved once however often it is sent, over the real middleware, route and SQL on
 * SQLite with the real migrations. A browser sends a request again by itself when its connection drops before the
 * answer, so the second sending may come after the first was saved, or while it is still being saved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/domain/types.ts'
import { MAX_ROWS_PER_REQUEST } from '#src/domain/data/ledgerParts.ts'
import { monthOverflowMessage } from '#src/domain/data/monthBound.ts'
import { REQUEST_KEY_HEADER, newRequestKey } from '#src/domain/data/requestKey.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { KEEP_SAVED_REQUEST_DAYS } from '#functions/_shared/savedRequests.ts'
import { OTHER, OWNER, createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { onRequestGet as captureStatus } from '#functions/api/capture-status/index.ts'
import { onRequestPost as postBulk } from './bulk'

const DAY = 24 * 60 * 60 * 1000

let sqlite: ReturnType<typeof migratedDatabase>
let d1: D1Database
let world: World
let ids: Record<string, { account: number; category: number; flag: number }>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T12:00:00Z') })
  sqlite = migratedDatabase()
  d1 = sqliteD1(sqlite, newStats())
  world = createExpenseWorld(sqlite, d1)
  ids = {}
  for (const owner of [OWNER, OTHER]) {
    const add = (sql: string) => Number(sqlite.prepare(sql).run(owner).lastInsertRowid)
    const label = add("INSERT INTO labels (name, color, owner) VALUES ('Trip', '#000000', ?)")
    ids[owner] = {
      account: add("INSERT INTO accounts (name, kind, settlement, owner) VALUES ('Card', 'credit', 'deferred', ?)"),
      category: add("INSERT INTO categories (name, owner) VALUES ('Food', ?)"),
      flag: add(`INSERT INTO flags (name, color, auto_label_id, owner) VALUES ('Work', '#000000', ${label}, ?)`),
    }
  }
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Rows that differ from each other in every field an import fills. */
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
      cancelled: i % 5 === 0,
      ...(i % 3 === 0 ? { notes: `Note ${i}` } : {}),
      ...(i % 4 === 0 && i % 3 === 1 ? { flagId: ids[owner]!.flag } : {}),
    }
  })

const send = (
  transactions: unknown,
  key: string | undefined,
  email = OWNER,
) =>
  world.call(postBulk, {
    method: 'POST',
    path: '/transactions/bulk',
    body: { transactions },
    email,
    ...(key === undefined ? {} : { headers: { [REQUEST_KEY_HEADER]: key } }),
  })

const ledger = (owner = OWNER): string[] =>
  (
    sqlite.prepare('SELECT description FROM transactions WHERE owner = ? ORDER BY id').all(owner) as {
      description: string
    }[]
  ).map((row) => row.description)

const keysKept = (owner = OWNER): number =>
  (sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events WHERE owner = ?').get(owner) as { n: number }).n

const answerOf = (response: Response) =>
  response.json<{ created: number; transactions: Transaction[]; error?: string }>()

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)

describe('a bulk create sent more than once with one key', () => {
  it.each([
    [1, 2],
    [7, 3],
    [100, 2],
    [100, 5],
    [1000, 2],
  ])('saves %i rows once when it is sent %i times, one after the other, with one answer', async (n, times) => {
    const rows = rowsFor(OWNER, n)
    const key = newRequestKey()
    const first = await send(rows, key)
    expect(first.status).toBe(201)
    const answer = await answerOf(first)
    expect(answer.created).toBe(n)
    expect(answer.transactions.map((row) => row.description)).toEqual(rows.map((row) => row.description))
    for (let i = 1; i < times; i += 1) {
      const again = await send(rows, key)
      expect(again.status).toBe(201)
      expect(await answerOf(again)).toEqual(answer)
    }
    expect(ledger()).toEqual(rows.map((row) => row.description))
    expect(keysKept()).toBe(1)
  })

  it.each([
    [1, 2],
    [100, 2],
    [33, 6],
  ])('saves %i rows once when %i sendings arrive together, with one answer for all', async (n, times) => {
    const rows = rowsFor(OWNER, n)
    const key = newRequestKey()
    // All have looked the key up, and found none, before the first batch is run.
    let waiting = 0
    let open = () => {}
    const all = new Promise<void>((resolve) => (open = resolve))
    const batch = d1.batch.bind(d1)
    vi.spyOn(d1, 'batch').mockImplementation(async (statements) => {
      if (statements.length > 3) {
        waiting += 1
        if (waiting === times) open()
        await all
      }
      return batch(statements)
    })
    const responses = await Promise.all(Array.from({ length: times }, () => send(rows, key)))
    expect(waiting).toBe(times)
    expect(responses.map((response) => response.status)).toEqual(responses.map(() => 201))
    const answers = await Promise.all(responses.map(answerOf))
    for (const answer of answers) expect(answer).toEqual(answers[0])
    expect(answers[0]!.created).toBe(n)
    expect(ledger()).toEqual(rows.map((row) => row.description))
  })

  it('answers with what the same rows get with no key', async () => {
    const withKey = await answerOf(await send(rowsFor(OWNER, 40), newRequestKey()))
    const without = await answerOf(await send(rowsFor(OWNER, 40), undefined))
    const plain = (rows: Transaction[]) => rows.map(({ id: _id, ...row }) => row)
    expect(plain(withKey.transactions)).toEqual(plain(without.transactions))
    // The rows with a flag took its label, in both.
    expect(withKey.transactions.filter((row) => (row.labelIds ?? []).length > 0)).toHaveLength(3)
    const columns = (from: number) =>
      sqlite
        .prepare(
          `SELECT date, budget_month, description, description_norm, account_id, category_id, type, amount_cents,
             cancelled, notes, plan_id, installment_index, flag_id, owner FROM transactions WHERE id >= ? ORDER BY id LIMIT 40`,
        )
        .all(from)
    expect(columns(withKey.transactions[0]!.id)).toEqual(columns(without.transactions[0]!.id))
  })

  it.each([
    [1, [0]],
    [8, [0, 7]],
    [25, [0, 1, 12]],
    [25, []],
  ])('gives the flag’s label to the rows of %i that have the flag, at %j, and to no row from before', async (n, at) => {
    const { account, category, flag } = ids[OWNER]!
    // Its label was taken off by hand.
    const before = sqlite
      .prepare(
        `INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents, flag_id)
         VALUES (?, '2026-02-03', '2026-02', 'Before', ?, ?, 'expense', 700, ?)`,
      )
      .run(OWNER, account, category, flag)
    const rows = rowsFor(OWNER, n).map(({ flagId: _flagId, ...row }, i) =>
      at.includes(i) ? { ...row, flagId: flag } : row,
    )
    const { transactions } = await answerOf(await send(rows, newRequestKey()))
    const label = sqlite.prepare('SELECT auto_label_id AS id FROM flags WHERE id = ?').get(flag) as { id: number }
    expect(transactions.map((row) => row.labelIds)).toEqual(rows.map((_, i) => (at.includes(i) ? [label.id] : [])))
    expect(
      sqlite.prepare('SELECT * FROM transaction_labels WHERE transaction_id = ?').all(Number(before.lastInsertRowid)),
    ).toEqual([])
  })

  it('answers with the rows as they are now when one was changed or deleted since', async () => {
    const rows = rowsFor(OWNER, 5)
    const key = newRequestKey()
    const { transactions } = await answerOf(await send(rows, key))
    sqlite.prepare("UPDATE transactions SET description = 'Changed' WHERE id = ?").run(transactions[1]!.id)
    sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(transactions[3]!.id)
    const again = await answerOf(await send(rows, key))
    expect(again.transactions.map((row) => row.description)).toEqual(['Row 1', 'Changed', 'Row 3', 'Row 5'])
    expect(ledger()).toHaveLength(4)
  })
})

describe('what is not a second sending', () => {
  it('saves the same rows again under a new key, and every time with no key', async () => {
    const rows = rowsFor(OWNER, 12)
    for (const key of [newRequestKey(), newRequestKey(), undefined, undefined]) {
      expect((await send(rows, key)).status).toBe(201)
    }
    expect(ledger()).toEqual([1, 2, 3, 4].flatMap(() => rows.map((row) => row.description)))
  })

  it('never takes one person’s key for another’s, and answers them alike', async () => {
    const key = newRequestKey()
    const mine = await send(rowsFor(OWNER, 8), key)
    const theirs = await send(rowsFor(OTHER, 8, 'Other'), key, OTHER)
    const unused = await send(rowsFor(OTHER, 8, 'Other'), newRequestKey(), OTHER)
    expect([mine.status, theirs.status, unused.status]).toEqual([201, 201, 201])
    const names = (from: Response) => answerOf(from).then((a) => a.transactions.map((row) => row.description))
    expect(await names(theirs)).toEqual(await names(unused))
    expect(ledger()).toHaveLength(8)
    expect(ledger(OTHER)).toHaveLength(16)
    // And each still has their own first answer.
    expect((await answerOf(await send(rowsFor(OWNER, 8), key))).transactions[0]!.description).toBe('Row 1')
    expect((await answerOf(await send(rowsFor(OTHER, 8, 'Other'), key, OTHER))).transactions[0]!.description).toBe(
      'Other 1',
    )
    expect([ledger().length, ledger(OTHER).length]).toEqual([8, 16])
  })

  type Row = ReturnType<typeof rowsFor>[number]
  const third = (change: (row: Row) => Partial<Row>) => (rows: Row[]) =>
    rows.map((row, i) => (i === 2 ? { ...row, ...change(row) } : row))

  it.each<[string, (rows: Row[]) => Row[]]>([
    ['one cent more', third((row) => ({ amountCents: row.amountCents + 1 }))],
    ['another date', third(() => ({ date: '2026-03-28' }))],
    ['another month', third(() => ({ budgetMonth: '2026-04' }))],
    ['another name', third(() => ({ description: 'Different' }))],
    ['another account', third((row) => ({ accountId: row.accountId + 1 }))],
    ['another category', third((row) => ({ categoryId: row.categoryId + 1 }))],
    ['another type', third(() => ({ type: 'expense' }))],
    ['one cancelled', third(() => ({ cancelled: true }))],
    ['a note', third(() => ({ notes: 'New' }))],
    ['a flag', third(() => ({ flagId: ids[OWNER]!.flag }))],
    ['one row fewer', (rows) => rows.slice(0, -1)],
    ['another order', (rows) => rows.toReversed()],
  ])('refuses a key that comes again with %s, and loses nothing without a word', async (_what, changed) => {
    const key = newRequestKey()
    const rows = rowsFor(OWNER, 5)
    await send(rows, key)
    expect((await send(changed(rows), key)).status).toBe(409)
    expect(ledger()).toEqual(rows.map((row) => row.description))
  })

  it.each([
    ['accountId', 'account', OWNER, OTHER, 1, 0],
    ['accountId', 'account', OTHER, OWNER, 9, 8],
    ['categoryId', 'category', OWNER, OTHER, 6, 0],
    ['categoryId', 'category', OTHER, OWNER, 4, 2],
    ['flagId', 'flag', OWNER, OTHER, 30, 29],
    ['flagId', 'flag', OTHER, OWNER, 3, 1],
  ] as const)('refuses a row in another person’s %s (%s, %s in that of %s), and saves none of %i', async (...of) => {
    const [field, kind, sender, victim, n, at] = of
    const key = newRequestKey()
    const rows = rowsFor(sender, n)
    const response = await send(
      rows.map((row, i) => (i === at ? { ...row, [field]: ids[victim]![kind] } : row)),
      key,
      sender,
    )
    expect(response.status).toBe(400)
    expect([ledger(sender), ledger(victim), keysKept(sender)]).toEqual([[], [], 0])
    // The key was not used up by the refusal.
    expect((await send(rows, key, sender)).status).toBe(201)
    expect(ledger(sender)).toHaveLength(n)
  })

  it.each(['', 'short', 'a'.repeat(65), 'has a space in it', 'quote"quote"quote'])(
    'refuses %j as a key and saves nothing',
    async (key) => {
      const response = await send(rowsFor(OWNER, 2), key)
      expect(response.status).toBe(400)
      expect(ledger()).toEqual([])
    },
  )

  it('refuses an instalment under a key, since a batch cannot number it', async () => {
    const [row] = rowsFor(OWNER, 1)
    const response = await send([{ ...row, planId: 1 }], newRequestKey())
    expect(response.status).toBe(400)
    expect(ledger()).toEqual([])
  })
})

describe('when the first sending was not saved', () => {
  it('saves nothing of a request that fails at any row, and all of it when the same request is sent again', async () => {
    quiet()
    const rows = rowsFor(OWNER, 20)
    for (const at of [1, 11, 20]) {
      const key = newRequestKey()
      sqlite.exec(
        `CREATE TRIGGER stop BEFORE INSERT ON transactions WHEN NEW.description = 'Row ${at}' BEGIN SELECT RAISE(ABORT, 'stopped'); END`,
      )
      const before = ledger().length
      expect((await send(rows, key)).status).toBe(500)
      expect(ledger()).toHaveLength(before)
      sqlite.exec('DROP TRIGGER stop')
      expect((await send(rows, key)).status).toBe(201)
      expect((await send(rows, key)).status).toBe(201)
      expect(ledger()).toHaveLength(before + 20)
    }
  })

  it('names the month that has no room, and saves nothing, whether the check or the batch finds it', async () => {
    const fill = (rows: number) =>
      sqlite
        .prepare(
          `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?)
           INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
           SELECT ?, '2026-03-10', '2026-03', 'Filler', ?, ?, 'expense', 500 FROM r`,
        )
        .run(rows, OWNER, ids[OWNER]!.account, ids[OWNER]!.category)
    fill(MAX_ROWS_PER_REQUEST - 2)
    // 27 rows put three in March, where there is room for two.
    const refused = await send(rowsFor(OWNER, 27), newRequestKey())
    expect([refused.status, (await answerOf(refused)).error]).toEqual([409, monthOverflowMessage('2026-03')])

    sqlite.exec("DELETE FROM transactions WHERE description = 'Filler' AND id % 2 = 0")
    const batch = d1.batch.bind(d1)
    vi.spyOn(d1, 'batch').mockImplementation((statements) => {
      // Another device fills the month after the check.
      if (statements.length > 3) fill(MAX_ROWS_PER_REQUEST - ledger().length - 1)
      return batch(statements)
    })
    const late = await send(rowsFor(OWNER, 27), newRequestKey())
    expect([late.status, (await answerOf(late)).error]).toEqual([409, monthOverflowMessage('2026-03')])
    expect(ledger().filter((name) => name !== 'Filler')).toEqual([])
    expect(keysKept()).toBe(0)
  })
})

describe('when the first sending was saved and something then goes wrong', () => {
  /** The first sending is saved just before the second runs `point`, as when both are on their way. */
  const savedBefore = (
    point: RegExp,
    rows: unknown,
    key: string,
    then: () => void,
  ) => {
    let first: Promise<Response> | undefined
    const prepare = d1.prepare.bind(d1)
    vi.spyOn(d1, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (first || !point.test(sql)) return statement
      first = send(rows, key)
      const held = first.then(then)
      const bind = statement.bind.bind(statement)
      statement.bind = (...values) => {
        const bound = bind(...values)
        const firstOf = bound.first.bind(bound)
        const allOf = bound.all.bind(bound)
        return Object.assign(bound, { first: () => held.then(firstOf), all: () => held.then(() => allOf()) })
      }
      return statement
    })
  }

  it('does not say that a month is full when the rows that fill it are its own', async () => {
    const rows = rowsFor(OWNER, 1)
    sqlite
      .prepare(
        `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?)
         INSERT INTO transactions (owner, date, budget_month, description, account_id, category_id, type, amount_cents)
         SELECT ?, '2026-01-10', '2026-01', 'Filler', ?, ?, 'expense', 500 FROM r`,
      )
      .run(MAX_ROWS_PER_REQUEST - 1, OWNER, ids[OWNER]!.account, ids[OWNER]!.category)
    const key = newRequestKey()
    savedBefore(/FROM ledger_months WHERE owner = \? AND budget_month IN/, rows, key, () => undefined)
    const again = await send(rows, key)
    expect(again.status).toBe(201)
    expect((await answerOf(again)).transactions.map((row) => row.description)).toEqual(['Row 1'])
    expect(ledger().filter((name) => name !== 'Filler')).toEqual(['Row 1'])
  })

  it('answers with the rows when the database saved them and its answer was lost', async () => {
    const batch = d1.batch.bind(d1)
    vi.spyOn(d1, 'batch').mockImplementation(async (statements) => {
      const results = await batch(statements)
      if (statements.length > 3) throw new Error('D1_ERROR: Network connection lost.')
      return results
    })
    const response = await send(rowsFor(OWNER, 30), newRequestKey())
    expect(response.status).toBe(201)
    expect((await answerOf(response)).created).toBe(30)
    expect(ledger()).toHaveLength(30)
  })
})

describe('the keys that are kept', () => {
  it('remembers a key for a week and forgets it with the next import after that, for this person alone', async () => {
    const old = newRequestKey()
    await send(rowsFor(OWNER, 2), old)
    await send(rowsFor(OTHER, 2), old, OTHER)
    vi.setSystemTime(Date.now() + KEEP_SAVED_REQUEST_DAYS * DAY)
    await send(rowsFor(OWNER, 3, 'Later'), newRequestKey())
    expect((await send(rowsFor(OWNER, 2), old)).status).toBe(201)
    expect([ledger().length, keysKept()]).toEqual([5, 2])
    vi.setSystemTime(Date.now() + 1)
    await send(rowsFor(OWNER, 1, 'Last'), newRequestKey())
    expect([keysKept(), keysKept(OTHER)]).toEqual([2, 1])
  })

  it('never removes a captured payment, however old, when it forgets the old keys', async () => {
    const start = Date.now()
    const old = newRequestKey()
    const recent = newRequestKey()
    const sendAt = async (
      daysAgo: number,
      owner: string,
      n: number,
      key: string,
    ) => {
      vi.setSystemTime(start - daysAgo * DAY)
      expect((await send(rowsFor(owner, n), key, owner)).status).toBe(201)
    }
    // Less than a week apart for each, so that only the last two imports below have an old key to forget.
    await sendAt(12, OTHER, 5, old)
    await sendAt(8.5, OWNER, 3, old)
    await sendAt(6, OTHER, 2, recent)
    await sendAt(2, OWNER, 4, recent)

    const capture = sqlite.prepare(
      `INSERT INTO capture_events (id, owner, key_id, source, replay_key, kind, amount_cents, currency, merchant_raw,
         body, occurred_at, local_date, offset_minutes, received_at)
       VALUES (?, ?, ?, ?, ?, 'card-purchase', ?, 'EUR', ?, ?, ?, ?, 60, ?)`,
    )
    for (const [i, owner] of [OWNER, OTHER].entries()) {
      for (const [j, daysAgo] of [400 + i, 31, 8 - i / 2, 7 + 1 / DAY, 6 - i, 0].entries()) {
        const at = new Date(start - daysAgo * DAY).toISOString()
        const source = ['wallet', 'example-bank', 'bulk-create'][j % 3]!
        // Two of them have the very text of an import's key as their own.
        const replay = [old, recent][j] ?? `push-${j}`
        capture.run(
          `event-${i}-${j}`,
          owner,
          `device-${i}`,
          source,
          replay,
          1000 + 37 * i + j,
          `Shop ${j}`,
          `Paid ${j}`,
          at,
          at.slice(0, 10),
          at,
        )
      }
    }
    const captured = () =>
      sqlite.prepare("SELECT * FROM capture_events WHERE source <> '-bulk-create' ORDER BY id").all()
    const keys = (owner: string) =>
      sqlite
        .prepare(
          "SELECT replay_key AS k FROM capture_events WHERE source = '-bulk-create' AND owner = ? ORDER BY rowid",
        )
        .all(owner)
        .map((row) => row.k)
    const before = captured()
    expect(before).toHaveLength(12)

    const mine = newRequestKey()
    await sendAt(0, OWNER, 1, mine)
    expect(captured()).toEqual(before)
    expect([keys(OWNER), keys(OTHER)]).toEqual([
      [recent, mine],
      [old, recent],
    ])
    const theirs = newRequestKey()
    await sendAt(0, OTHER, 6, theirs)
    expect(captured()).toEqual(before)
    expect([keys(OWNER), keys(OTHER)]).toEqual([
      [recent, mine],
      [recent, theirs],
    ])
  })

  it('keeps no rows, text or amounts beside a key, and an id that says nothing of it', async () => {
    const key = newRequestKey()
    await send(rowsFor(OWNER, 3), key)
    const kept = sqlite.prepare('SELECT * FROM capture_events').get() as Record<string, unknown>
    expect(String(kept.id)).not.toContain(key)
    expect(Object.entries(kept).filter(([, value]) => value !== null)).toEqual(
      Object.entries({
        id: kept.id,
        owner: OWNER,
        key_id: '-bulk-create',
        source: '-bulk-create',
        replay_key: key,
        kind: '-bulk-create',
        occurred_at: '2026-12-20T12:00:00.000Z',
        local_date: '2026-12-20',
        offset_minutes: 0,
        received_at: '2026-12-20T12:00:00.000Z',
        slots: kept.slots,
        grouped: 0,
      }),
    )
    expect(JSON.parse(String(kept.slots))).toEqual({
      lastId: expect.any(Number) as number,
      rows: 3,
      asked: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
    })
  })

  it('is no captured payment to the screens that count them', async () => {
    const read = async () => (await world.call(captureStatus, { path: '/../capture-status' })).json()
    const before = await read()
    await send(rowsFor(OWNER, 3), newRequestKey())
    expect(await read()).toEqual(before)
  })

  it('is found by the unique index, and the old ones by the index on when they came', () => {
    const plan = (
      sql: string,
      ...values: string[]
    ) =>
      (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as { detail: string }[]).map((r) => r.detail).join()
    expect(
      plan('SELECT slots FROM capture_events WHERE owner = ? AND source = ? AND replay_key = ?', 'a', 'b', 'c'),
    ).toContain('USING INDEX idx_capture_events_replay (owner=? AND source=? AND replay_key=?)')
    expect(
      plan('DELETE FROM capture_events WHERE owner = ? AND source = ? AND received_at < ?', 'a', 'b', 'c'),
    ).toContain('idx_capture_events_source (owner=? AND source=? AND received_at<?)')
  })
})
