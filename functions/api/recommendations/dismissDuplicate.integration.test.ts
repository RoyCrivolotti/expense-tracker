// @vitest-environment node
/**
 * Dismiss duplicate, end to end: an announced bill and its charge go through the real capture Worker into the database
 * the routes read, and the announcement is dismissed as the charge's duplicate through the real middleware and route.
 * Wordings, merchants and amounts are invented.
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
import { onRequestPost as dismiss } from './[id]/dismiss'
import { onRequestPost as dismissDuplicate } from './[id]/dismiss-duplicate'

let world: World
let sqlite: ReturnType<typeof migratedDatabase>
let bearer: string

beforeEach(async () => {
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const created = await createCaptureKey(
    createD1CaptureRepository(world.env),
    OWNER,
    'Phone',
    new Date('2027-01-01T00:00:00Z'),
  )
  bearer = created!.key
})

/** Sends one push written at `at`, received a minute later. The id of its payment, or null when it was not stored. */
async function push(
  title: string,
  body: string,
  at: string,
): Promise<string | null> {
  const env = { DB: world.env.DB, OWNER_EMAIL: OWNER, CAPTURE_REPLAY_SECRET: 'replay-secret' }
  const before = (sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events').get() as { n: number }).n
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
      now: () => new Date(Date.parse(at) + 60_000),
      log: () => undefined,
    },
  )
  expect(response.status).toBe(200)
  const after = (sqlite.prepare('SELECT COUNT(*) AS n FROM capture_events').get() as { n: number }).n
  if (after === before) return null
  return (sqlite.prepare('SELECT rec_id FROM capture_events ORDER BY rowid DESC LIMIT 1').get() as { rec_id: string })
    .rec_id
}

interface Bill {
  merchant: string
  written: string
  /** The day the bank names, in the same month as every other bill here. */
  day: string
}

const BILLS: Bill[] = [
  { merchant: 'Agua Ejemplo', written: '3,05', day: '05' },
  { merchant: 'Luz Ficticia', written: '1.249,99', day: '12' },
  { merchant: 'Gas Inventado', written: '64,20', day: '19' },
  { merchant: 'Red Imaginaria', written: '0,99', day: '26' },
]

const announce = (b: Bill) =>
  push(
    'Aviso de recibo',
    `El 2027-03-${b.day} se cobrará el recibo de ${b.written} EUR de ${b.merchant} en la cuenta **0042`,
    `2027-03-${String(Number(b.day) - 2).padStart(2, '0')}T09:15:00+01:00`,
  )
const charge = (b: Bill) =>
  push('Movimiento', `Movimiento de -${b.written} EUR en la cuenta **0042`, `2027-03-${b.day}T06:40:00+01:00`)

/** An announced bill and its charge, both waiting. */
async function waitingTwice(b: Bill): Promise<{ notice: string; charged: string }> {
  return { notice: (await announce(b))!, charged: (await charge(b))! }
}

function asDuplicate(
  id: string,
  body: unknown,
) {
  return world.call(dismissDuplicate, {
    method: 'POST',
    path: `/../recommendations/${id}/dismiss-duplicate`,
    params: { id },
    body,
  })
}

const plainly = (id: string) =>
  world.call(dismiss, { method: 'POST', path: `/../recommendations/${id}/dismiss`, params: { id }, body: {} })

interface Learned {
  accepts: number
  dismissals: number
  dismiss_streak: number
  ignored_at: string | null
}

/** What the wording of the push behind a payment has learned. */
const learnedFor = (recId: string) =>
  sqlite
    .prepare(
      `SELECT t.accepts, t.dismissals, t.dismiss_streak, t.ignored_at FROM capture_templates t
       JOIN capture_events e ON e.template_id = t.template_id AND e.owner = t.owner WHERE e.rec_id = ?`,
    )
    .get(recId) as unknown as Learned

const stateOf = (id: string) =>
  (sqlite.prepare('SELECT state FROM recommendations WHERE id = ?').get(id) as { state: string }).state
const outcomeOf = (id: string) =>
  (sqlite.prepare('SELECT outcome FROM capture_events WHERE rec_id = ?').get(id) as { outcome: string | null }).outcome

/** An account and a category to add a payment with. */
async function seedLists(): Promise<{ accountId: number; categoryId: number }> {
  const seeded = async (
    handler: Handler,
    path: string,
    body: unknown,
  ) => (await (await world.call(handler, { method: 'POST', path, body })).json<{ id: number }>()).id
  const accountId = await seeded(postAccount, '/accounts', {
    name: 'Debit',
    kind: 'debit',
    settlement: 'immediate',
    active: true,
  })
  const categoryId = await seeded(postCategory, '/categories', {
    name: 'Home',
    monthlyBudgetCents: 0,
    sortOrder: 0,
    active: true,
  })
  return { accountId, categoryId }
}

const addCharge = (
  id: string,
  accountId: number,
  categoryId: number,
) =>
  world.call(submit, {
    method: 'POST',
    path: `/../recommendations/${id}/submit`,
    params: { id },
    body: {
      date: '2027-03-12',
      budgetMonth: '2027-03',
      description: 'Electricity',
      accountId,
      categoryId,
      type: 'expense',
      amountCents: 124999,
      cancelled: false,
      allowDuplicate: true,
    },
  })

describe('Dismiss duplicate', () => {
  it('takes the announcement off the list, keeps the charge and records a dismissal', async () => {
    const { notice, charged } = await waitingTwice(BILLS[0]!)

    expect((await asDuplicate(notice, { charge: charged })).status).toBe(200)

    expect([stateOf(notice), stateOf(charged)]).toEqual(['dismissed', 'open'])
    // The diagnostics count it with the other dismissals, as before.
    expect(outcomeOf(notice)).toBe('dismissed')
    expect(outcomeOf(charged)).toBeNull()
  })

  it('three times never mutes the announcements, and the next bill announced is still stored', async () => {
    const notices: string[] = []
    for (const b of BILLS.slice(0, 3)) {
      const { notice, charged } = await waitingTwice(b)
      notices.push(notice)
      expect((await asDuplicate(notice, { charge: charged })).status).toBe(200)
    }

    for (const n of notices)
      expect(learnedFor(n)).toEqual({ accepts: 0, dismissals: 0, dismiss_streak: 0, ignored_at: null })
    expect(await announce(BILLS[3]!)).toEqual(expect.any(String))
    const status = await createD1CaptureRepository(world.env).countMutedTemplates(OWNER)
    expect(status).toEqual([])
  })

  it.each(['notice', 'charged'] as const)(
    "teaches as little as Don't add on the %s, which leaves the other half waiting and the next pair stored",
    async (half) => {
      for (const b of BILLS.slice(0, 3)) {
        const pair = await waitingTwice(b)
        const before = [learnedFor(pair.notice), learnedFor(pair.charged)]
        expect((await plainly(pair[half])).status).toBe(200)
        expect([learnedFor(pair.notice), learnedFor(pair.charged)]).toEqual(before)
        expect(stateOf(half === 'notice' ? pair.charged : pair.notice)).toBe('open')
      }

      expect(await waitingTwice(BILLS[3]!)).toEqual({
        notice: expect.any(String) as unknown,
        charged: expect.any(String) as unknown,
      })
    },
  )
})

describe('Dismiss duplicate refuses', () => {
  it('a body that names no charge, and changes nothing', async () => {
    const { notice } = await waitingTwice(BILLS[0]!)

    for (const body of [{}, { charge: 7 }, { charge: 'not-an-id' }, []]) {
      expect((await asDuplicate(notice, body)).status).toBe(400)
    }
    expect(stateOf(notice)).toBe('open')
  })

  it('a charge that is not there', async () => {
    const { notice } = await waitingTwice(BILLS[0]!)

    const response = await asDuplicate(notice, { charge: '0b0c0d0e-1111-4222-8333-444455556666' })

    expect(response.status).toBe(404)
    expect(stateOf(notice)).toBe('open')
  })

  it('the charge dismissed as the duplicate of its announcement, which would let a charge go uncounted', async () => {
    const { notice, charged } = await waitingTwice(BILLS[0]!)

    expect((await asDuplicate(charged, { charge: notice })).status).toBe(409)
    expect([stateOf(notice), stateOf(charged)]).toEqual(['open', 'open'])
  })

  it('an announcement and a charge too late to be its bill', async () => {
    const notice = (await announce(BILLS[0]!))!
    const late = (await push('Movimiento', 'Movimiento de -3,05 EUR en la cuenta **0042', '2027-03-20T06:40:00+01:00'))!

    expect((await asDuplicate(notice, { charge: late })).status).toBe(409)
    expect(stateOf(notice)).toBe('open')
  })

  it('an announcement decided already, and counts nothing a second time', async () => {
    const { notice, charged } = await waitingTwice(BILLS[0]!)
    await asDuplicate(notice, { charge: charged })

    expect((await asDuplicate(notice, { charge: charged })).status).toBe(409)
    expect((await plainly(notice)).status).toBe(409)
    expect(learnedFor(notice)).toMatchObject({ dismissals: 0, dismiss_streak: 0 })
  })
})

describe('Dismiss duplicate gives the charge its announcement’s merchant', () => {
  type Listed = Recommendation & {
    named: boolean
    suggestion: { description: string | null; categoryId: number | null }
  }
  const listed = async (id: string) =>
    (
      await (await world.call(list, { path: '/../recommendations' })).json<{ recommendations: Listed[] }>()
    ).recommendations.find((r) => r.id === id)
  const textOf = (id: string) =>
    (sqlite.prepare('SELECT merchant_raw FROM recommendations WHERE id = ?').get(id) as { merchant_raw: string | null })
      .merchant_raw

  /** The first bill teaches the wording where the merchant sits, so every later announcement names it. */
  async function namedPair(b: Bill) {
    await announce(BILLS[0]!)
    return waitingTwice(b)
  }

  it('lists the charge under the merchant, as a named payment', async () => {
    const { notice, charged } = await namedPair(BILLS[1]!)
    expect((await listed(charged))?.named).toBe(false)

    await asDuplicate(notice, { charge: charged })

    expect(await listed(charged)).toMatchObject({ merchantRaw: 'Luz Ficticia', named: true })
    expect(await listed(notice)).toBeUndefined()
  })

  it('carries nothing from an announcement that names no merchant', async () => {
    const { notice, charged } = await waitingTwice(BILLS[0]!)
    const before = textOf(charged)

    await asDuplicate(notice, { charge: charged })

    expect(textOf(charged)).toBe(before)
    expect((await listed(charged))?.named).toBe(false)
  })

  it('keeps a name the charge has of its own', async () => {
    const { notice, charged } = await namedPair(BILLS[1]!)
    sqlite.prepare('UPDATE recommendations SET merchant_raw = ? WHERE id = ?').run('Otro Nombre', charged)

    await asDuplicate(notice, { charge: charged })

    expect(textOf(charged)).toBe('Otro Nombre')
  })

  it('keeps a name the charge got after it was read, and carries nothing when the announcement is not decided', async () => {
    const { notice, charged } = await namedPair(BILLS[1]!)
    const repo = createD1CaptureRepository(world.env)
    const at = '2027-03-13T00:00:00.000Z'
    const nameTo = { id: charged, was: 'something it no longer says', name: 'Luz Ficticia' }

    expect(await repo.decideRecommendation(OWNER, notice, { state: 'dismissed', at, nameTo })).toBe(true)
    expect(textOf(charged)).toBe('Movimiento de -1.249,99 EUR en la cuenta **0042')

    const again = { ...nameTo, was: textOf(charged) }
    expect(await repo.decideRecommendation(OWNER, notice, { state: 'dismissed', at, nameTo: again })).toBe(false)
    expect(textOf(charged)).toBe('Movimiento de -1.249,99 EUR en la cuenta **0042')
  })

  it('then the charge added teaches the merchant, so next month’s charge is suggested as the person named it', async () => {
    const { accountId, categoryId } = await seedLists()
    const { notice, charged } = await namedPair(BILLS[1]!)
    await asDuplicate(notice, { charge: charged })
    const added = await addCharge(charged, accountId, categoryId)
    expect(added.status).toBe(201)

    const next = await waitingTwice({ ...BILLS[1]!, day: '28' })
    await asDuplicate(next.notice, { charge: next.charged })

    expect((await listed(next.charged))?.suggestion).toMatchObject({ description: 'Electricity', categoryId })
  })

  it("then Don't add on the announcement left after its charge was added teaches its wording nothing", async () => {
    const { notice, charged } = await namedPair(BILLS[1]!)
    const { accountId, categoryId } = await seedLists()
    expect((await addCharge(charged, accountId, categoryId)).status).toBe(201)
    const before = learnedFor(notice)

    expect((await plainly(notice)).status).toBe(200)

    expect(learnedFor(notice)).toEqual(before)
  })

  it('then the charge dismissed too teaches its wording and the merchant nothing', async () => {
    const { notice, charged } = await namedPair(BILLS[1]!)
    await asDuplicate(notice, { charge: charged })

    expect((await plainly(charged)).status).toBe(200)

    expect(learnedFor(charged)).toEqual({ accepts: 0, dismissals: 0, dismiss_streak: 0, ignored_at: null })
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM capture_merchants').get()).toEqual({ n: 0 })
  })

  // A page that closes starts both requests at once, so the server may see the charge added first.
  it.each([
    ['dismissed, then added', ['dismiss', 'add'], ['Electricity']],
    ['added, then dismissed', ['add', 'dismiss'], []],
  ])(
    '%s: one transaction as the person saved it, and only the name it would teach depends on the order',
    async (_what, order, taught) => {
      const { accountId, categoryId } = await seedLists()
      const { notice, charged } = await namedPair(BILLS[1]!)
      for (const step of order) {
        const answer =
          step === 'add'
            ? await addCharge(charged, accountId, categoryId)
            : await asDuplicate(notice, { charge: charged })
        expect(answer.ok).toBe(true)
      }

      expect([stateOf(notice), stateOf(charged)]).toEqual(['dismissed', 'submitted'])
      const saved = sqlite.prepare('SELECT description, amount_cents, category_id FROM transactions').all()
      expect(saved).toMatchObject([{ description: 'Electricity', amount_cents: 124999, category_id: categoryId }])
      const names = sqlite.prepare('SELECT DISTINCT description FROM capture_merchants').all() as {
        description: string
      }[]
      expect(names.map((n) => n.description)).toEqual(taught)
    },
  )
})
