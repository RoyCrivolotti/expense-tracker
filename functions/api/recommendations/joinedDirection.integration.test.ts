// @vitest-environment node
/**
 * One movement, several pushes, and which way the money went: every push goes through the real capture Worker into the
 * database the routes read, and the review list and each decision go through the real routes. A push that states no
 * direction (no sign, and a wording with no learned type) takes the direction of a push joined to it; a push that
 * states one keeps it. Wordings and amounts are invented, and each case varies the amount, the currency and the order.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OWNER, createExpenseWorld, type Handler, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { createD1AccessRepository } from '#functions/_shared/adapters/d1AccessRepository.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { createCaptureKey } from '#src/domain/application/captureKeyService.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import { handleCapture } from '#workers/capture/src/handle.ts'
import { onRequestPost as postAccount } from '../expenses/accounts/index'
import { onRequestPost as postCategory } from '../expenses/categories/index'
import { onRequestGet as list } from './index'
import { onRequestPost as submit } from './[id]/submit'

let world: World
let sqlite: ReturnType<typeof migratedDatabase>
let accountId: number
let categoryId: number
let bearer: string

beforeEach(async () => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const seeded = async (
    handler: Handler,
    path: string,
    body: unknown,
  ) => (await (await world.call(handler, { method: 'POST', path, body })).json<{ id: number }>()).id
  accountId = await seeded(postAccount, '/accounts', {
    name: 'Debit',
    kind: 'debit',
    settlement: 'immediate',
    active: true,
  })
  categoryId = await seeded(postCategory, '/categories', {
    name: 'General',
    monthlyBudgetCents: 0,
    sortOrder: 0,
    active: true,
  })
  const created = await createCaptureKey(
    createD1CaptureRepository(world.env),
    OWNER,
    'Phone',
    new Date('2027-01-01T00:00:00Z'),
  )
  bearer = created!.key
})

type Wording = (
  written: string,
  currency: string,
) => [string, string]

/** A friend's transfer in, with no sign: the wording that has never been taught a type. */
const RECEIVED: Wording = (
  w,
  c,
) => ['Money in', `A friend sent you ${w} ${c}`]
/** The same kind of transfer out, with no sign. */
const SENT: Wording = (
  w,
  c,
) => ['Money out', `You sent ${w} ${c} to a friend`]
/** The bank's balance push, written without a sign either way. */
const BALANCE: Wording = (
  w,
  c,
) => ['Balance', `Your balance changed by ${w} ${c} on account **0042`]
/** Another bank's balance push, which writes a plus on money in and a minus on money out. */
const SIGNED_BALANCE: Wording = (
  w,
  c,
) => ['Account update', `Movement of ${w} ${c} on account **0077`]
/** A third wording for the same movement, which states nothing. */
const RECEIPT: Wording = (
  w,
  c,
) => ['Instant transfer', `Transfer of ${w} ${c} completed`]

/** Sends one push written at `at` (wall time with offset), received a second later, and answers its payment's id. */
async function push(
  wording: Wording,
  written: string,
  at: string,
  currency = 'EUR',
): Promise<string> {
  const [title, body] = wording(written, currency)
  const env = { DB: world.env.DB, OWNER_EMAIL: OWNER, CAPTURE_REPLAY_SECRET: 'replay-secret' }
  const response = await handleCapture(
    new Request('https://capture.example.test/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ source: 'mybank', title, body, date: at }),
    }),
    env,
    {
      captures: createD1CaptureRepository(env),
      access: createD1AccessRepository(env),
      now: () => new Date(Date.parse(at) + 1_000),
      log: () => undefined,
    },
  )
  expect(response.status).toBe(200)
  return (sqlite.prepare('SELECT rec_id FROM capture_events ORDER BY rowid DESC LIMIT 1').get() as { rec_id: string })
    .rec_id
}

const open = async () =>
  (await (await world.call(list, { path: '/../recommendations' })).json<{ recommendations: Recommendation[] }>())
    .recommendations

const typeOf = async (id: string) => (await open()).find((r) => r.id === id)?.suggestion?.type

async function save(
  id: string,
  type: string,
  amountCents: number,
): Promise<void> {
  const response = await world.call(submit, {
    method: 'POST',
    path: `/../recommendations/${id}/submit`,
    params: { id },
    body: {
      date: '2027-03-01',
      budgetMonth: '2027-03',
      description: 'Saved',
      accountId,
      categoryId,
      type,
      amountCents,
      cancelled: false,
      allowDuplicate: true,
    },
  })
  expect(response.status).toBe(201)
}

/** Teaches a wording a type the way the person does: one push of it alone, saved as that type. */
async function teach(
  wording: Wording,
  type: string,
  currency = 'EUR',
): Promise<void> {
  const id = await push(wording, '5,00', '2027-03-01T08:00:00+01:00', currency)
  await save(id, type, 500)
}

interface Case {
  name: string
  cents: number
  written: string
  currency: string
}

const CASES: Case[] = [
  { name: 'a small amount in euros', cents: 1800, written: '18,00', currency: 'EUR' },
  { name: 'thousands in euros', cents: 123456, written: '1.234,56', currency: 'EUR' },
  { name: 'cents in dollars', cents: 99, written: '0,99', currency: 'USD' },
]

const AT = '2027-03-10T21:54:54+01:00'
const SECOND_LATER = '2027-03-10T21:54:55+01:00'
const MINUTE_LATER = '2027-03-10T21:55:54+01:00'

describe('a push that states no direction, joined by one that does', () => {
  it.each(CASES)('money received, then a balance push learned as income, is income: $name', async (c) => {
    await teach(BALANCE, 'income', c.currency)
    const id = await push(RECEIVED, c.written, AT, c.currency)
    expect(await push(BALANCE, c.written, SECOND_LATER, c.currency)).toBe(id)
    expect((await open()).find((r) => r.id === id)?.suggestion).toMatchObject({
      type: 'income',
      reasons: ['new-shape'],
    })
  })

  it.each(CASES)('the same two the other way round make the same income: $name', async (c) => {
    await teach(BALANCE, 'income', c.currency)
    const id = await push(BALANCE, c.written, AT, c.currency)
    expect(await push(RECEIVED, c.written, SECOND_LATER, c.currency)).toBe(id)
    expect((await open()).map((r) => r.id)).toEqual([id])
    expect(await typeOf(id)).toBe('income')
  })

  it.each(CASES)('money received, then a balance push with a plus, is income: $name', async (c) => {
    const id = await push(RECEIVED, c.written, AT, c.currency)
    expect(await push(SIGNED_BALANCE, `+${c.written}`, SECOND_LATER, c.currency)).toBe(id)
    expect(await typeOf(id)).toBe('income')
  })

  it.each(CASES)('money sent, then a balance push learned as an expense, is an expense: $name', async (c) => {
    await teach(BALANCE, 'expense', c.currency)
    const id = await push(SENT, c.written, AT, c.currency)
    expect(await push(BALANCE, c.written, MINUTE_LATER, c.currency)).toBe(id)
    expect(await typeOf(id)).toBe('expense')
  })

  it('money sent and a balance push with a minus stay two payments, both money out', async () => {
    const sent = await push(SENT, '42,10', AT)
    const balance = await push(SIGNED_BALANCE, '-42,10', SECOND_LATER)
    expect(balance).not.toBe(sent)
    expect(await typeOf(sent)).toBe('expense')
    expect(await typeOf(balance)).toBe('expense')
  })

  it('three pushes of one movement take the direction of the one that knows it', async () => {
    await teach(BALANCE, 'income')
    const id = await push(RECEIVED, '7,35', AT)
    expect(await push(RECEIPT, '7,35', SECOND_LATER)).toBe(id)
    expect(await push(BALANCE, '7,35', MINUTE_LATER)).toBe(id)
    expect(await typeOf(id)).toBe('income')
  })

  it('stays the default expense when the joined pushes disagree about the direction', async () => {
    await teach(BALANCE, 'income')
    await teach(RECEIPT, 'expense')
    const id = await push(RECEIVED, '7,35', AT)
    expect(await push(RECEIPT, '7,35', SECOND_LATER)).toBe(id)
    expect(await push(BALANCE, '7,35', MINUTE_LATER)).toBe(id)
    expect(await typeOf(id)).toBe('expense')
  })

  it('stays the default expense when the joined push states no direction either', async () => {
    const id = await push(RECEIVED, '64,20', AT)
    expect(await push(RECEIPT, '64,20', SECOND_LATER)).toBe(id)
    expect(await typeOf(id)).toBe('expense')
  })

  it('never meets a zero amount, which makes no payment to fill', async () => {
    await teach(BALANCE, 'income')
    const before = (await open()).length
    await push(RECEIVED, '0,00', AT)
    await push(BALANCE, '0,00', SECOND_LATER)
    expect((await open()).length).toBe(before)
  })
})

describe('a push that states its own direction keeps it', () => {
  it('a wording learned as an expense stays an expense when a balance push learned as income joins it', async () => {
    await teach(BALANCE, 'income')
    await teach(SENT, 'expense')
    const id = await push(SENT, '18,00', AT)
    expect(await push(BALANCE, '18,00', SECOND_LATER)).toBe(id)
    expect(await typeOf(id)).toBe('expense')
  })

  it('a wording learned as income stays income when a balance push learned as an expense joins it', async () => {
    await teach(BALANCE, 'expense')
    await teach(RECEIVED, 'income')
    const id = await push(RECEIVED, '18,00', AT)
    expect(await push(BALANCE, '18,00', SECOND_LATER)).toBe(id)
    expect(await typeOf(id)).toBe('income')
  })

  it('a push with a plus is never joined by one with a minus, so each keeps its own sign', async () => {
    const plus = await push(SIGNED_BALANCE, '+18,00', AT)
    const minus = await push(SENT, '-18,00', SECOND_LATER)
    expect(minus).not.toBe(plus)
    expect(await typeOf(plus)).toBe('income')
    expect(await typeOf(minus)).toBe('expense')
  })
})

describe('the limits of the fill', () => {
  it('an answered payment is not joined by a late push, and keeps what was saved', async () => {
    await teach(BALANCE, 'income')
    const id = await push(RECEIVED, '18,00', AT)
    await save(id, 'expense', 1800)
    const late = await push(BALANCE, '18,00', SECOND_LATER)
    expect(late).not.toBe(id)
    const saved = sqlite.prepare('SELECT state FROM recommendations WHERE id = ?').get(id) as { state: string }
    expect(saved.state).not.toBe('open')
    expect((await open()).map((r) => r.id)).toEqual([late])
  })

  it('money sent and the same amount received, both without a sign, are one payment held for a look', async () => {
    // Nothing in either push tells the two apart: no sign, and only the received wording has learned a type. Whether
    // such a pair should join is the join rule's question. The fill takes the learned income, which is wrong for money
    // sent, but only while the sent wording is new, so the card is never added in one tap.
    await teach(RECEIVED, 'income')
    const id = await push(SENT, '25,00', AT)
    expect(await push(RECEIVED, '25,00', MINUTE_LATER)).toBe(id)
    const [rec] = await open()
    expect(rec?.id).toBe(id)
    expect(rec?.suggestion).toMatchObject({ type: 'income', reasons: ['new-shape'] })
  })

  it('does not fill from a learned type once the payment’s own wording has been accepted', async () => {
    // A push with a minus teaches its wording no type, so the money-sent wording is accepted and still states nothing.
    await teach(RECEIVED, 'income')
    const signed = await push(SENT, '-5,00', '2027-03-02T08:00:00+01:00')
    await save(signed, 'expense', 500)
    const id = await push(SENT, '25,00', AT)
    expect(await push(RECEIVED, '25,00', MINUTE_LATER)).toBe(id)
    expect((await open()).find((r) => r.id === id)?.suggestion).toMatchObject({ type: 'expense', reasons: [] })
  })

  it('does not count the filled direction as an edit when the person saves it', async () => {
    await teach(BALANCE, 'income')
    const id = await push(RECEIVED, '18,00', AT)
    await push(BALANCE, '18,00', SECOND_LATER)
    await save(id, 'income', 1800)
    // The outcome names what the person changed from the card; the type is not among them, as the card showed income.
    const { outcome } = sqlite.prepare('SELECT outcome FROM capture_events WHERE rec_id = ? LIMIT 1').get(id) as {
      outcome: string
    }
    expect(outcome).toMatch(/^edited:/)
    expect(outcome).not.toMatch(/type/)
  })

  it('teaches the unsigned wording only what the person saved', async () => {
    await teach(BALANCE, 'income')
    const id = await push(RECEIVED, '18,00', AT)
    await push(BALANCE, '18,00', SECOND_LATER)
    const wordingType = () =>
      (
        sqlite
          .prepare(
            `SELECT t.type FROM capture_templates t JOIN capture_events e ON e.template_id = t.template_id
             WHERE e.rec_id = ? AND e.grouped = 0`,
          )
          .get(id) as { type: string | null }
      ).type
    expect(wordingType()).toBeNull()
    await save(id, 'income', 1800)
    expect(wordingType()).toBe('income')
  })
})
