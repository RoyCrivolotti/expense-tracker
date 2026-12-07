import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { readNoticeContext } from '#functions/_shared/adapters/d1CaptureNotices.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import type { Slot } from '#src/domain/capture/index.ts'
import type { PaymentNotice } from '#src/domain/capture/notice.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { NOTICE_PAGE, noticeReader, paymentFacts } from './notices'
import type { ReadNotices } from './notices'
import { noticesOf, summaryPayload } from './summaries'

const ALICE = 'alice@example.com'
const BOB = 'bob@example.com'
const T0 = '2026-11-12T11:30:05.000Z'

let db: DatabaseSync
let repo: CaptureRepository
let read: ReadNotices
let n = 0

const run = (
  sql: string,
  ...params: Array<string | number | null>
) => db.prepare(sql).run(...params)

beforeEach(async () => {
  db = migratedDatabase()
  n = 0
  const env = { DB: sqliteD1(db) }
  repo = createD1CaptureRepository(env)
  read = noticeReader(repo, (owner) => readNoticeContext(env.DB, owner))
  for (const owner of [ALICE, BOB]) {
    await repo.createKey({ keyId: `k-${owner}`, owner, label: 'Phone', secretHash: 'h', createdAt: T0 })
  }
  const category =
    'INSERT INTO categories (id, owner, name, monthly_budget_cents, sort_order, active) VALUES (?, ?, ?, 0, 1, ?)'
  run(category, 7, ALICE, 'Groceries', 1)
  run(category, 8, ALICE, 'Old hobby', 0)
  run(category, 9, ALICE, 'Health', 1)
  run(category, 20, BOB, 'Travel', 1)
  const account =
    "INSERT INTO accounts (id, owner, name, kind, settlement, active) VALUES (?, ?, ?, 'debit', 'immediate', ?)"
  run(account, 3, ALICE, 'Main', 1)
  run(account, 4, ALICE, 'Closed', 0)
  run(account, 30, BOB, 'Main', 1)
})

interface Push {
  owner?: string
  merchant?: string
  amountCents?: number
  template?: string
  localDate?: string
  time?: string
}

const slotsFor = (cents: number): Slot[] => [
  {
    kind: 'number',
    index: 2,
    raw: (cents / 100).toFixed(2).replace('.', ','),
    candidates: [{ cents, mark: 'comma' }],
    currency: 'EUR',
    negative: false,
  },
]

/** One stored push and the open payment it made, at midday unless told otherwise. Invented data. */
async function push(o: Push = {}): Promise<string> {
  n += 1
  const owner = o.owner ?? ALICE
  const templateId = o.template ?? 'known'
  const exists = db.prepare('SELECT 1 FROM capture_templates WHERE template_id = ?').get(templateId)
  const template = exists
    ? ({ kind: 'existing', templateId } as const)
    : ({ kind: 'new', template: { templateId, title: 'compra', skeleton: `compra ${templateId}` } } as const)
  const localDate = o.localDate ?? '2026-11-12'
  const amountCents = o.amountCents ?? 5730
  const occurredAt = `${localDate}T${o.time ?? '12:30:00'}+01:00`
  const id = `rec${String(n).padStart(4, '0')}`
  const recorded = await repo.recordCapture(
    {
      id: `e${n}`,
      keyId: `k-${owner}`,
      source: 'mybank',
      replayKey: `r${n}`,
      kind: 'push',
      amountCents,
      currency: 'EUR',
      merchantRaw: o.merchant ?? 'SUPERMKT EXAMPLE',
      last4: null,
      accountDigits: null,
      shapeId: `shape-${templateId}`,
      occurredAt: new Date(occurredAt).toISOString(),
      localDate,
      offsetMinutes: 60,
      receivedAt: new Date(occurredAt).toISOString(),
      body: null,
      slots: JSON.stringify(slotsFor(amountCents)),
    },
    {
      id,
      accountId: null,
      amountCents,
      currency: 'EUR',
      occurredAt,
      localDate,
      merchantRaw: o.merchant ?? 'SUPERMKT EXAMPLE',
      descriptionSuggested: null,
      suggestedType: 'expense',
      createdAt: new Date(occurredAt).toISOString(),
    },
    undefined,
    template,
  )
  expect(recorded).toBe('created')
  return id
}

/** The wording has been added from before, on this account. */
const accept = (
  template = 'known',
  accountId: number | null = 3,
) => run('UPDATE capture_templates SET accepts = 2, account_id = ? WHERE template_id = ?', accountId, template)

/** The person added this merchant before, under this name and category. */
const remember = (
  key: string,
  description: string,
  categoryId: number | null,
  votes = 3,
  owner = ALICE,
) =>
  run(
    'INSERT INTO capture_merchants (owner, key, amount_cents, description, category_id, votes, last_seen) VALUES (?, ?, -1, ?, ?, ?, ?)',
    owner,
    key,
    description,
    categoryId,
    votes,
    T0,
  )

const noticeOf = async (
  id: string,
  owner = ALICE,
): Promise<PaymentNotice | undefined> => (await read(owner)).notices.find((x) => x.id === id)

describe('what the Worker says of an open payment, from the list the app reads', () => {
  it('is ready with the person’s own name and category once the wording and the merchant are known', async () => {
    const id = await push()
    accept()
    remember('supermkt example', 'Supermarket', 7)
    expect(await noticeOf(id)).toEqual({
      id,
      amountCents: 5730,
      currency: 'EUR',
      name: 'Supermarket',
      type: 'expense',
      twice: false,
      verdict: { ready: true, type: 'expense', category: 'Groceries' },
    })
  })

  it('needs a look for a wording never added, then for a merchant never added, in that order of telling', async () => {
    const id = await push()
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'no-account' })
    accept()
    expect(await noticeOf(id)).toMatchObject({
      name: 'SUPERMKT EXAMPLE',
      verdict: { ready: false, reason: 'no-category' },
    })
    remember('supermkt example', 'Supermarket', 7, 1)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'new-merchant' })
  })

  it('does not call ready a payment whose category or account is no longer in use', async () => {
    const id = await push()
    accept()
    remember('supermkt example', 'Supermarket', 8)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'no-category' })
    run('UPDATE capture_merchants SET category_id = 7')
    accept('known', 4)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'no-account' })
    accept('known', 3)
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
  })

  it('reads the person’s rollover day for the budget month edge, and the first of the month without one', async () => {
    const id = await push({ localDate: '2026-11-24', time: '23:40:00' })
    accept()
    remember('supermkt example', 'Supermarket', 7)
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
    run('INSERT INTO settings (owner, budget_rollover_day) VALUES (?, 25)', ALICE)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'month-edge' })
    run('UPDATE settings SET budget_rollover_day = NULL')
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
  })

  it('asks about two waiting payments of one amount that may be one, and counts their money once', async () => {
    await push()
    accept()
    // Hours apart, so the two are not joined into one payment at receipt.
    await push({ template: 'alert', merchant: 'A movement on your account', time: '18:05:00' })
    remember('supermkt example', 'Supermarket', 7)
    const { notices } = await read(ALICE)
    expect(notices.map((x) => x.verdict)).toEqual([
      { ready: false, reason: 'same-payment' },
      { ready: false, reason: 'same-payment' },
    ])
    expect(notices.filter((x) => x.twice)).toHaveLength(1)
  })

  it('reads one person’s payments, categories and accounts only', async () => {
    const id = await push({ owner: BOB })
    remember('supermkt example', 'Trip food', 7, 3, BOB)
    accept('known', 3)
    expect((await noticeOf(id, BOB))?.verdict).toEqual({ ready: false, reason: 'no-account' })
    accept('known', 30)
    expect((await noticeOf(id, BOB))?.verdict).toEqual({ ready: false, reason: 'no-category' })
    run('UPDATE capture_merchants SET category_id = 20')
    expect((await noticeOf(id, BOB))?.verdict).toEqual({ ready: true, type: 'expense', category: 'Travel' })
    expect((await read(ALICE)).notices).toEqual([])
  })

  it('leaves out a payment added or dismissed since it was captured', async () => {
    const [added, dismissed, waiting] = [
      await push(),
      await push({ amountCents: 1890 }),
      await push({ amountCents: 3500 }),
    ]
    await repo.decideRecommendation(ALICE, added, { state: 'submitted', txnId: 1, at: T0 })
    await repo.decideRecommendation(ALICE, dismissed, { state: 'dismissed', at: T0 })
    const open = await read(ALICE)
    expect(open.notices.map((x) => x.id)).toEqual([waiting])
    expect(open.complete).toBe(true)
  })

  it('says it has not read them all past a page, and reads exactly a page at the limit', async () => {
    const rec = (i: number) => ({
      id: `bulk-${String(i).padStart(4, '0')}`,
      owner: ALICE,
      accountId: null,
      amountCents: 100 + i,
      currency: 'EUR',
      occurredAt: '2026-11-12T12:30:00+01:00',
      localDate: '2026-11-12',
      merchantRaw: null,
      descriptionSuggested: null,
      suggestedType: 'expense' as const,
      createdAt: T0,
    })
    for (let i = 0; i < NOTICE_PAGE; i += 1) await repo.createRecommendation(rec(i))
    expect(await read(ALICE)).toMatchObject({ complete: true, notices: { length: NOTICE_PAGE } })
    await repo.createRecommendation(rec(NOTICE_PAGE))
    expect(await read(ALICE)).toMatchObject({ complete: false, notices: { length: NOTICE_PAGE } })
  })
})

const ready = (
  id: string,
  amountCents: number | null,
  over: Partial<PaymentNotice> = {},
): PaymentNotice => ({
  id,
  amountCents,
  currency: 'EUR',
  name: 'Supermarket',
  type: 'expense',
  twice: false,
  verdict: { ready: true, type: 'expense', category: 'Groceries' },
  ...over,
})
const look = (
  id: string,
  amountCents: number | null,
  over: Partial<PaymentNotice> = {},
): PaymentNotice =>
  ready(id, amountCents, { name: 'Pharmacy', verdict: { ready: false, reason: 'new-merchant' }, ...over })

describe('what the payload carries of a payment', () => {
  it('is what would be saved and the verdict, and no amount where there is none to show', () => {
    expect(paymentFacts(ready('a', 5730))).toEqual({
      amountCents: 5730,
      currency: 'EUR',
      merchant: 'Supermarket',
      ready: true,
      type: 'expense',
      category: 'Groceries',
    })
    expect(paymentFacts(look('b', null, { name: null }))).toEqual({
      merchant: null,
      ready: false,
      reason: 'new-merchant',
    })
    expect(paymentFacts(look('c', 1820, { currency: null }))).toEqual({
      merchant: 'Pharmacy',
      ready: false,
      reason: 'new-merchant',
    })
  })
})

describe('the summary payload with the split', () => {
  const summary = (count: number) => ({ count, totalCents: 9999, currency: 'EUR', onlyId: count === 1 ? 'a' : null })
  const payload = (notices: PaymentNotice[]) =>
    JSON.parse(summaryPayload(summary(notices.length), { notices, complete: true })) as Record<string, unknown>

  it('carries the one payment as a push of its own would show it, and still opens it', () => {
    expect(payload([ready('a', 5730)])).toEqual({
      v: 1,
      kind: 'summary',
      url: '/?review=a',
      count: 1,
      totalCents: 9999,
      currency: 'EUR',
      only: {
        amountCents: 5730,
        currency: 'EUR',
        merchant: 'Supermarket',
        ready: true,
        type: 'expense',
        category: 'Groceries',
      },
      open: 1,
    })
  })

  it('carries the split, the money each way and the one that needs a look, over the count and total as before', () => {
    const notices = [ready('a', 5730), ready('b', 320_000, { type: 'income' }), look('c', 1890), ready('d', 124_900)]
    expect(payload(notices)).toEqual({
      v: 1,
      kind: 'summary',
      url: '/',
      count: 4,
      totalCents: 9999,
      currency: 'EUR',
      ready: 3,
      look: 1,
      outCents: 5730 + 1890 + 124_900,
      inCents: 320_000,
      lookOne: { amountCents: 1890, currency: 'EUR', merchant: 'Pharmacy', ready: false, reason: 'new-merchant' },
      open: 4,
    })
  })

  it('names no payment when none or several need a look', () => {
    expect(payload([ready('a', 5730), ready('b', 1890)])).toMatchObject({
      ready: 2,
      look: 0,
      outCents: 7620,
      inCents: 0,
    })
    expect(payload([ready('a', 5730), ready('b', 1890)])).not.toHaveProperty('lookOne')
    const two = payload([look('a', 5730), look('b', 1890), ready('c', 100)])
    expect(two).toMatchObject({ ready: 1, look: 2 })
    expect(two).not.toHaveProperty('lookOne')
  })

  it('stays within a push message however long the names are', () => {
    const long = 'x'.repeat(200)
    const body = summaryPayload(summary(2), {
      notices: [ready('a', 1, { name: long }), look('b', 2, { name: long })],
      complete: true,
    })
    expect(new TextEncoder().encode(body).length).toBeLessThan(3000)
  })
})

describe('the open payments a summary is split by', () => {
  const summary = { count: 2, totalCents: 7620, currency: 'EUR', onlyId: null }
  const open = { notices: [ready('a', 5730), look('b', 1890)], complete: true }

  it('are the ones read, when they are all there and agree with the count', async () => {
    expect(await noticesOf(ALICE, summary, () => Promise.resolve(open))).toBe(open)
  })

  it('are none without a reader, when the read fails, past a page, or when a payment was decided in between', async () => {
    expect(await noticesOf(ALICE, summary, undefined)).toBeNull()
    expect(await noticesOf(ALICE, summary, () => Promise.reject(new Error('down')))).toBeNull()
    expect(await noticesOf(ALICE, summary, () => Promise.resolve({ ...open, complete: false }))).toBeNull()
    expect(await noticesOf(ALICE, { ...summary, count: 3 }, () => Promise.resolve(open))).toBeNull()
    expect(JSON.parse(summaryPayload(summary, null))).toEqual({
      v: 1,
      kind: 'summary',
      url: '/',
      count: 2,
      totalCents: 7620,
      currency: 'EUR',
      open: 2,
    })
  })

  it('asks for the person whose summary it is', async () => {
    const asked: string[] = []
    await noticesOf(BOB, summary, (owner) => {
      asked.push(owner)
      return Promise.resolve(open)
    })
    expect(asked).toEqual([BOB])
  })

  it('says of what is still waiting at 20:00, not of what was captured', async () => {
    const gone = await push()
    await push({ amountCents: 1890 })
    await push({ amountCents: 3500, merchant: 'PHARMACY EXAMPLE' })
    accept()
    remember('supermkt example', 'Supermarket', 7)
    await repo.decideRecommendation(ALICE, gone, { state: 'submitted', txnId: 1, at: T0 })
    const counted = await repo.summarizeOpen(ALICE)
    const body = JSON.parse(summaryPayload(counted, await noticesOf(ALICE, counted, read))) as Record<string, unknown>
    expect(body).toMatchObject({ count: 2, ready: 1, look: 1, outCents: 5390, inCents: 0 })
    expect(body.lookOne).toEqual({
      amountCents: 3500,
      currency: 'EUR',
      merchant: 'PHARMACY EXAMPLE',
      ready: false,
      reason: 'no-category',
    })
  })
})
