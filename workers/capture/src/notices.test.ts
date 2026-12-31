import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  SERIES_LOOKAHEAD_DAYS,
  SERIES_LOOKBACK_DAYS,
  readNoticeContext,
  readSeriesFor,
} from '#functions/_shared/adapters/d1CaptureNotices.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { descriptionNorm } from '#functions/_shared/descriptionNorm.ts'
import { MAX_SERIES_DESCRIPTIONS } from '#functions/_shared/capture/captureNoticesSql.ts'
import type { Slot } from '#src/domain/capture/index.ts'
import type { PaymentNotice } from '#src/domain/capture/notice.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { NOTICE_PAGE, noticeReader, paymentFacts } from './notices'
import type { ReadNotices } from './notices'
import { noticesOf, summaryBody, summaryPayload } from './summaries'

const ALICE = 'alice@example.com'
const BOB = 'bob@example.com'
const T0 = '2026-11-12T11:30:05.000Z'

let db: DatabaseSync
let repo: CaptureRepository
let read: ReadNotices
let d1: D1Database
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
  d1 = env.DB
  read = noticeReader(repo, {
    context: (owner) => readNoticeContext(env.DB, owner),
    series: (
      owner,
      payments,
    ) => readSeriesFor(env.DB, owner, payments),
  })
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

  it('is never ready as a refund the wording learned, and is ready as the expense or income it learned', async () => {
    const id = await push()
    accept()
    remember('supermkt example', 'Supermarket', 7)
    const learn = (type: string) => run('UPDATE capture_templates SET type = ?, type_streak = 2', type)
    for (const type of ['expense', 'income']) {
      learn(type)
      expect((await noticeOf(id))?.verdict).toEqual({ ready: true, type, category: 'Groceries' })
    }
    learn('refund')
    expect(await noticeOf(id)).toMatchObject({ type: 'refund', verdict: { ready: false, reason: 'refund' } })
  })

  it('needs a look for a wording never added, then for a merchant saved only once, in that order of telling', async () => {
    const id = await push()
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'no-account' })
    accept()
    expect(await noticeOf(id)).toMatchObject({
      name: 'SUPERMKT EXAMPLE',
      verdict: { ready: false, reason: 'no-category' },
    })
    remember('supermkt example', 'Supermarket', 7, 1)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'saved-once' })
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

let txn = 0
/** A typed row. The description's normal form is written as the app writes it. Invented data. */
function row(
  description: string,
  date: string,
  amountCents: number,
  over: { owner?: string; accountId?: number; categoryId?: number; type?: string; cancelled?: number } = {},
) {
  txn += 1
  run(
    `INSERT INTO transactions (id, owner, date, budget_month, description, description_norm, account_id, category_id,
      type, amount_cents, cancelled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    txn,
    over.owner ?? ALICE,
    date,
    date.slice(0, 7),
    description,
    descriptionNorm(description),
    over.accountId ?? 3,
    over.categoryId ?? 9,
    over.type ?? 'expense',
    amountCents,
    over.cancelled ?? 0,
  )
}

/** A charge on the same day of each of these months. */
const monthly = (
  description: string,
  day: string,
  amountCents: number,
  months: string[] = ['2026-08', '2026-09', '2026-10'],
  over: Parameters<typeof row>[3] = {},
) => months.forEach((month) => row(description, `${month}-${day}`, amountCents, over))

describe('a payment that fits one of the person’s monthly bills', () => {
  /** A payment the wording and the merchant are known for, so only a series can keep it from being ready. */
  async function known(o: Push = {}): Promise<string> {
    const id = await push(o)
    accept()
    if (!db.prepare('SELECT 1 FROM capture_merchants').get()) remember('supermkt example', 'Supermarket', 7)
    return id
  }

  it('is ready with no series, and needs a look once three monthly charges of its price lead up to its day', async () => {
    const id = await known()
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
    monthly('Video Stream', '12', 5730)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'monthly' })
  })

  it('stays ready when the series is the merchant’s own name, another price, another day, or money the other way', async () => {
    const id = await known()
    monthly('Supermarket', '12', 5730)
    monthly('Other Price', '12', 5731)
    monthly('Other Day', '25', 5730)
    monthly('Money In', '12', 5730, undefined, { type: 'income' })
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
  })

  it('asks about a name that is a monthly charge of another, fixed price, from the series read for the name alone', async () => {
    const id = await known()
    // No row at the payment's price: the series is found by the person's name for the merchant.
    monthly('Supermarket', '20', 4990)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'other-price' })
    run('DELETE FROM transactions')
    // A bill under that name that changes every month says nothing of what is usual.
    for (const [month, cents] of [
      ['2026-08', 4990],
      ['2026-09', 5210],
      ['2026-10', 4725],
    ] as const) {
      row('Supermarket', `${month}-20`, cents)
    }
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
  })

  it('asks which of two, whether it moved, and the type of an investment', async () => {
    const id = await known()
    monthly('Music Plan', '12', 5730)
    monthly('Cloud Box', '13', 5730)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'which-monthly' })
    run('DELETE FROM transactions')
    monthly('Gym', '12', 5730, undefined, { accountId: 4 })
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'moved-account' })
    run('DELETE FROM transactions')
    monthly('Index Plan', '12', 5730, undefined, { type: 'investment' })
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'check-type' })
  })

  it('counts neither cancelled rows, a plan’s payments nor another person’s rows as a series', async () => {
    const id = await known()
    monthly('Cancelled', '12', 5730, undefined, { cancelled: 1 })
    monthly('Bobs Bill', '12', 5730, undefined, { owner: BOB })
    monthly('Plan', '12', 5730)
    run("UPDATE transactions SET plan_id = 1 WHERE description = 'Plan'")
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
  })

  it('reads the series the person’s name for it is too, and asks which when that one is due as well', async () => {
    const id = await known()
    monthly('Video Stream', '12', 5730)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'monthly' })
    monthly('Supermarket', '11', 4990)
    expect((await noticeOf(id))?.verdict).toEqual({ ready: false, reason: 'which-monthly' })
  })

  it('looks for the series at the price the wording taught, not the one the push was first read with', async () => {
    const id = await known({ amountCents: 573 })
    monthly('Video Stream', '12', 5730)
    expect((await noticeOf(id))?.verdict.ready).toBe(true)
    // The template now reads the amount ten times larger, as the person corrected it once.
    run('UPDATE capture_events SET slots = ? WHERE rec_id = ?', JSON.stringify(slotsFor(5730)), id)
    run('UPDATE capture_templates SET amount_slot = 2, amount_mark = ? WHERE template_id = ?', 'comma', 'known')
    const notice = await noticeOf(id)
    expect(notice?.amountCents).toBe(5730)
    expect(notice?.verdict.ready).toBe(false)
    expect(await readSeriesFor(d1, ALICE, await repo.listOpenRecommendations(ALICE, 10))).toHaveLength(1)
  })

  it('says nothing at all, so the notification falls back, when the series cannot be read', async () => {
    await known()
    const broken = noticeReader(repo, {
      context: (owner) => readNoticeContext(d1, owner),
      series: () => Promise.reject(new Error('down')),
    })
    await expect(broken(ALICE)).rejects.toThrow('down')
  })

  describe('reading only the series a payment could fit', () => {
    const paymentOn = (
      localDate: string,
      amountCents = 5730,
    ) => [
      {
        id: 'p',
        accountId: null,
        amountCents,
        currency: 'EUR',
        occurredAt: `${localDate}T12:00:00+01:00`,
        localDate,
        createdAt: T0,
        merchantRaw: null,
        suggestedType: 'expense' as const,
      },
    ]
    const labels = async (
      localDate: string,
      amountCents?: number,
    ) => (await readSeriesFor(d1, ALICE, paymentOn(localDate, amountCents))).map((s) => s.label).sort()

    it('reads every row of a series whose price a payment has, however far back it goes, and no other series', async () => {
      const months = Array.from(
        { length: 24 },
        (_, i) => `${2024 + Math.floor((i + 10) / 12)}-${String(((i + 10) % 12) + 1).padStart(2, '0')}`,
      )
      monthly('Video Stream', '12', 5730, months)
      monthly('Gym', '12', 2500)
      const [series] = await readSeriesFor(d1, ALICE, paymentOn('2026-11-12'))
      expect(series).toMatchObject({ label: 'Video Stream', amountCents: 5730 })
      expect(series!.newestDates.length + series!.olderGaps.length).toBe(24)
      expect(await labels('2026-11-12')).toEqual(['Video Stream'])
    })

    /** Older charges at another price, so only the newest row can lead to the series. */
    const repriced = () => {
      monthly('Video Stream', '12', 4990, ['2026-08', '2026-09'])
      row('Video Stream', '2026-10-12', 5730)
    }
    const fromNewest = (days: number) =>
      new Date(Date.parse('2026-10-12') + days * 86_400_000).toISOString().slice(0, 10)

    it('reaches a series whose newest charge is within the window before the payment, and none past it', async () => {
      repriced()
      expect(await labels(fromNewest(SERIES_LOOKBACK_DAYS))).toEqual(['Video Stream'])
      expect(await labels(fromNewest(SERIES_LOOKBACK_DAYS + 1))).toEqual([])
    })

    it('reaches a series whose newest charge is dated after the payment, up to the window and no further', async () => {
      repriced()
      expect(await labels(fromNewest(-SERIES_LOOKAHEAD_DAYS))).toEqual(['Video Stream'])
      expect(await labels(fromNewest(-SERIES_LOOKAHEAD_DAYS - 1))).toEqual([])
    })

    it('reads nothing for payments with no amount, and the series a payment’s own name names', async () => {
      monthly('Video Stream', '12', 5730)
      expect(await readSeriesFor(d1, ALICE, [{ ...paymentOn('2026-11-12')[0]!, amountCents: null }])).toEqual([])
      const named = {
        ...paymentOn('2026-11-12', 4990)[0]!,
        suggestion: {
          description: ' VIDEO stream',
          categoryId: 7,
          type: 'expense' as const,
          accountId: 3,
          amountCents: 4990,
          sightings: 3,
          settled: true,
          reasons: [],
        },
      }
      expect((await readSeriesFor(d1, ALICE, [named])).map((s) => s.label)).toEqual(['Video Stream'])
    })

    it('refuses to read past its limit of descriptions, so no series is left out unnoticed', async () => {
      monthly('Video Stream', '12', 5730)
      for (let i = 0; i < MAX_SERIES_DESCRIPTIONS - 1; i += 1) row(`Shop ${i}`, '2026-09-02', 5730)
      expect(await labels('2026-11-12')).toEqual(['Video Stream'])
      row('One more', '2026-09-02', 5730)
      await expect(labels('2026-11-12')).rejects.toThrow('too many descriptions')
    })

    it('never reads another person’s rows', async () => {
      monthly('Bobs Bill', '12', 5730, undefined, { owner: BOB })
      expect(await labels('2026-11-12')).toEqual([])
    })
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

describe('what the payload carries of a payment the bank announced', () => {
  it('is the day it named, and whether the money leaves or arrives then', () => {
    const announced = (type: PaymentNotice['type']) =>
      paymentFacts(look('d', 4715, { type, verdict: { ready: false, reason: 'announced', due: '2026-12-14' } }))
    expect(announced('expense')).toEqual({
      amountCents: 4715,
      currency: 'EUR',
      merchant: 'Pharmacy',
      ready: false,
      reason: 'announced',
      due: '2026-12-14',
      type: 'expense',
    })
    expect(announced('income')).toMatchObject({ due: '2026-12-14', type: 'income' })
    expect(announced(null)).not.toHaveProperty('type')
  })
})

describe('the summary payload with the split', () => {
  const summary = (count: number) => ({
    count,
    due: count,
    totalCents: 9999,
    currency: 'EUR',
    onlyId: count === 1 ? 'a' : null,
  })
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
  const summary = { count: 2, due: 2, totalCents: 7620, currency: 'EUR', onlyId: null }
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

  it('still gives the count and the total when the split itself fails', async () => {
    const broken = { notices: [null as never], complete: true }
    const one = { ...summary, count: 1, onlyId: 'a' }
    expect(await summaryBody(ALICE, one, () => Promise.resolve(broken))).toBe(summaryPayload(one))
    expect(await summaryBody(ALICE, summary, () => Promise.resolve(open))).toBe(summaryPayload(summary, open))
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
    const counted = await repo.summarizeOpen(ALICE, new Date())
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
