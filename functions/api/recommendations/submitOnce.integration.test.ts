// @vitest-environment node
/**
 * Adding a captured payment with a key: the payment is saved once and the recommendation is marked, however often the
 * request is sent and wherever the first sending stopped, and a repeat is answered as the first one was. Somebody
 * else's decision, or the person's own on another device, still stands.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/domain/types.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, createExpenseWorld, type Handler, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { meetBeforeSaving } from '#functions/_shared/testing/savingBatches.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { onRequestPost as postTransaction } from '../expenses/transactions/index'
import { onRequestPost as submit } from './[id]/submit'
import { onRequestPost as dismiss } from './[id]/dismiss'

const ID = '00000000-0000-4000-8000-000000000007'
const KEY = 'press-of-add-on-a-card'

let world: World
let d1: D1Database
let sqlite: ReturnType<typeof migratedDatabase>
const ids: Record<string, { accountId: number; categoryId: number }> = {}

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  sqlite = migratedDatabase()
  d1 = sqliteD1(sqlite, newStats())
  world = createExpenseWorld(sqlite, d1)
  for (const owner of [OWNER, OTHER]) {
    const add = (sql: string) => Number(sqlite.prepare(sql).run(owner).lastInsertRowid)
    ids[owner] = {
      accountId: add("INSERT INTO accounts (name, kind, settlement, owner) VALUES ('Card', 'debit', 'immediate', ?)"),
      categoryId: add("INSERT INTO categories (name, owner) VALUES ('Food', ?)"),
    }
  }
  await createD1CaptureRepository(world.env).createRecommendation({
    id: ID,
    owner: OWNER,
    accountId: ids[OWNER]!.accountId,
    amountCents: 1250,
    currency: 'EUR',
    occurredAt: '2026-03-02T08:59:00.000Z',
    localDate: '2026-03-02',
    merchantRaw: 'CAFE EXAMPLE',
    descriptionSuggested: null,
    suggestedType: 'expense',
    createdAt: '2026-03-02T09:00:00.000Z',
  })
})

const payment = (over: Record<string, unknown> = {}) => ({
  date: '2026-03-02',
  budgetMonth: '2026-03',
  description: 'Coffee',
  ...ids[OWNER]!,
  type: 'expense',
  amountCents: 1250,
  cancelled: false,
  ...over,
})
const call = (
  handler: Handler,
  action: string,
  body: unknown,
  key?: string,
  email = OWNER,
) =>
  world.call(handler, {
    method: 'POST',
    path: `/../recommendations/${ID}/${action}`,
    params: { id: ID },
    body,
    email,
    ...(key ? { headers: { [REQUEST_KEY_HEADER]: key } } : {}),
  })
const add = (
  key: string | undefined = KEY,
  over?: Record<string, unknown>,
) => call(submit, 'submit', payment(over), key)
const rows = () => sqlite.prepare('SELECT id, description FROM transactions ORDER BY id').all()
const recommendation = () =>
  sqlite.prepare('SELECT state, txn_id FROM recommendations WHERE id = ?').get(ID) as {
    state: string
    txn_id: number | null
  }
const expectAddedOnce = () => {
  expect(rows()).toHaveLength(1)
  expect(recommendation()).toEqual({ state: 'submitted', txn_id: rows()[0]!.id })
}

/** Runs `then` once, just before the first statement that matches. */
const before = (
  statement: RegExp,
  then: () => void,
) => {
  let done = false
  world.intercept((sql) => {
    if (done || !statement.test(sql)) return
    done = true
    then()
  })
}
const MARK = /^\s*UPDATE recommendations\s+SET state/

describe('a captured payment added with a key', () => {
  it('is saved once and answered alike each time', async () => {
    const first = await add()
    expect(first.status).toBe(201)
    const answer = await first.json()
    for (let i = 0; i < 2; i += 1) {
      const again = await add()
      expect(again.status).toBe(201)
      expect(await again.json()).toEqual(answer)
    }
    expectAddedOnce()
  })

  it.each([2, 5])('is saved once when %i sendings arrive together', async (times) => {
    const waited = meetBeforeSaving(d1, times)
    const responses = await Promise.all(Array.from({ length: times }, () => add()))
    expect(waited()).toBe(times)
    expect(responses.map((response) => response.status)).toEqual(responses.map(() => 201))
    const saved = await Promise.all(responses.map((response) => response.json<Transaction>()))
    expect(new Set(saved.map((row) => row.id)).size).toBe(1)
    expectAddedOnce()
  })

  it('is finished by the next sending when the first saved the payment and stopped before it marked it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    before(MARK, () => {
      throw new Error('stopped')
    })
    expect((await add()).status).toBe(500)
    expect([rows().length, recommendation().state]).toEqual([1, 'open'])
    // The payment just saved looks like the one it came from, which is no reason to ask about it.
    expect((await add()).status).toBe(201)
    expectAddedOnce()
  })

  it('with no key is taken back when it cannot be marked, as before', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    before(MARK, () => {
      throw new Error('stopped')
    })
    expect((await call(submit, 'submit', payment())).status).toBe(500)
    expect(rows()).toEqual([])
    expect((await call(submit, 'submit', payment())).status).toBe(201)
    expect((await call(submit, 'submit', payment())).status).toBe(409)
    expectAddedOnce()
  })

  it('answers with the payment when the mark was made and the database’s answer to it was lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const prepare = d1.prepare.bind(d1)
    const spy = vi.spyOn(d1, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (!MARK.test(sql)) return statement
      const bind = statement.bind.bind(statement)
      statement.bind = (...values) => {
        const bound = bind(...values)
        const lost = async (run: () => Promise<unknown>) => {
          await run()
          throw new Error('D1_ERROR: Network connection lost.')
        }
        return Object.assign(bound, {
          run: lost.bind(null, bound.run.bind(bound)),
          first: lost.bind(null, bound.first.bind(bound)),
          all: lost.bind(null, bound.all.bind(bound)),
        })
      }
      return statement
    })
    const first = await add()
    spy.mockRestore()
    expect([201, 500]).toContain(first.status)
    expect((await add()).status).toBe(201)
    expectAddedOnce()
  })
})

describe('what is still refused', () => {
  it('a payment decided on another device: dismissed, or added there under a key of its own', async () => {
    await call(dismiss, 'dismiss', {})
    expect((await add()).status).toBe(409)
    expect(rows()).toEqual([])
    sqlite.exec("UPDATE recommendations SET state = 'open', decided_at = NULL")
    expect((await add('press-on-another-device')).status).toBe(201)
    const refused = await add()
    expect([refused.status, await refused.json()]).toMatchObject([409, {}])
    expectAddedOnce()
  })

  it('and it leaves no payment behind when that decision comes between saving and marking', async () => {
    before(MARK, () =>
      sqlite.exec("UPDATE recommendations SET state = 'dismissed', decided_at = '2026-03-02T10:00:00.000Z'"),
    )
    expect((await add()).status).toBe(409)
    expect(rows()).toEqual([])
    expect(recommendation()).toEqual({ state: 'dismissed', txn_id: null })
  })

  it('a second sending with other details, which says what was saved', async () => {
    const saved = await (await add()).json()
    const refused = await add(KEY, { amountCents: 1300, description: 'Lunch' })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'saved-differently', saved: [saved] })
    expectAddedOnce()
  })

  it('and the payment that was saved is not offered again when the first sending stopped before it marked it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    before(MARK, () => {
      throw new Error('stopped')
    })
    expect((await add()).status).toBe(500)
    expect(recommendation().state).toBe('open')
    expect((await add(KEY, { amountCents: 1300 })).status).toBe(409)
    expectAddedOnce()
  })

  it('a payment that looks like one already typed, with a key as without one', async () => {
    await world.call(postTransaction, {
      method: 'POST',
      path: '/transactions',
      body: payment({ description: 'Typed' }),
    })
    const refused = await add()
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'possible-duplicate' })
    expect(rows()).toHaveLength(1)
    expect((await add(KEY, { allowDuplicate: true })).status).toBe(201)
    expect((await add(KEY, { allowDuplicate: true })).status).toBe(201)
    expect(rows()).toHaveLength(2)
  })

  it('another person, whose key and body say nothing to them', async () => {
    await add()
    const theirs = await call(submit, 'submit', payment(ids[OTHER]), KEY, OTHER)
    expect(theirs.status).toBe(404)
    expect((await call(submit, 'submit', payment(), 'short')).status).toBe(400)
    expectAddedOnce()
  })
})
