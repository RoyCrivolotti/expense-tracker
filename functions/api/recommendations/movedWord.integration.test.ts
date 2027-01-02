// @vitest-environment node
/**
 * What the one-off move of a source word (scripts/copy-capture-word.ts --move) leaves behind, through the real Worker and
 * routes. One person's bank sent the typed word and was moved; another history, the same to the letter, came under the
 * app's name from the start. Every new message must do the same to both. Banks, shops and amounts are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createD1AccessRepository } from '#functions/_shared/adapters/d1AccessRepository.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { OWNER, createExpenseWorld, pinClock, type Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { applyMove, planMove } from '#scripts/copyCaptureWord/move.ts'
import { createCaptureKey } from '#src/domain/application/captureKeyService.ts'
import { captureStatus } from '#src/domain/application/captureStatusService.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { handleCapture } from '#workers/capture/src/handle.ts'
import { onRequestPost as ignore } from '../capture-templates/[id]/ignore'
import { onRequestPost as postAccount } from '../expenses/accounts/index'
import { onRequestPost as postCategory } from '../expenses/categories/index'
import { onRequestPost as submit } from './[id]/submit'

const NOW = '2026-11-03T20:00:00.000Z'
const ASK = { person: OWNER, from: 'north', to: 'northcards' }
type Sender = 'typed' | 'app'
type Push = [title: string, body: string, time: string]

const PAID = (
  shop: string,
  amount: string,
) => `Paid ${amount} EUR at ${shop} with card *4321`
const at = (
  hour: string,
  day = '03',
) => `2026-11-${day}T${hour}:00+01:00`

async function bank(sender: Sender) {
  const sqlite = migratedDatabase()
  const db = sqliteD1(sqlite)
  const world = createExpenseWorld(sqlite, db)
  const captures = createD1CaptureRepository(world.env)
  const { key } = (await createCaptureKey(captures, OWNER, 'Phone', new Date(NOW)))!
  const post = async (
    handler: Handler,
    path: string,
    body: unknown,
    params = {},
  ) => {
    const response = await world.call(handler, { method: 'POST', path, body, params })
    expect(response.status).toBeLessThan(300)
    return response.json<{ id: number }>()
  }
  const account = { name: 'Card', kind: 'debit', settlement: 'immediate', active: true }
  const { id: accountId } = await post(postAccount, '/accounts', account)
  const food = { name: 'Food', monthlyBudgetCents: 0, sortOrder: 0, active: true }
  const { id: categoryId } = await post(postCategory, '/categories', food)

  async function send(
    by: Sender,
    [title, body, date]: Push,
  ): Promise<string> {
    const reasons: string[] = []
    const names = { typed: { source: 'north' }, app: { app: 'NorthCards', bundle: 'com.example.north', subtitle: '' } }
    const request = new Request('https://capture.example.test/capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...names[by], title, body, date }),
    })
    await handleCapture(
      request,
      { ...world.env, CAPTURE_REPLAY_SECRET: 'replay-secret' },
      {
        captures,
        access: createD1AccessRepository(world.env),
        now: () => new Date(NOW),
        log: (line) => void reasons.push(line.reason),
      },
    )
    return reasons.join()
  }
  const sql = <T>(text: string) => sqlite.prepare(text).all() as T[]
  const last = () =>
    sql<{ rec_id: string; template_id: string }>(
      'SELECT rec_id, template_id FROM capture_events ORDER BY rowid DESC LIMIT 1',
    )[0]!
  async function add(
    push: Push,
    description: string,
    type: string,
    amountCents: number,
  ) {
    await send(sender, push)
    const id = last().rec_id
    const date = push[2].slice(0, 10)
    const row = { date, budgetMonth: date.slice(0, 7), description, accountId, categoryId, type, amountCents }
    const body = { ...row, cancelled: false, allowDuplicate: true }
    await post(submit, `/../recommendations/${id}/submit`, body, { id })
  }

  /** The months before: taught wordings, a muted one, one never answered, and two payments still waiting. */
  async function history() {
    const card = { source: { typed: 'north', app: 'northcards' }[sender], digitsKind: 'card', digits: '4321' } as const
    await captures.saveCard(OWNER, { ...card, accountId })
    await add(['Card payment', PAID('Corner Kiosk', '20,00'), at('08:00', '02')], 'Papers', 'expense', 2000)
    await add(['Card payment', PAID('Example Cafe', '21,00'), at('09:00', '02')], 'Coffee', 'expense', 2100)
    await add(['Card payment', PAID('Shop 24 Hours', '22,00'), at('10:00', '02')], 'Snacks', 'expense', 2200)
    await add(['Returned', 'Money back 9,50 EUR on card *4321', at('11:00', '02')], 'Coat', 'refund', 950)
    await add(['Returned', 'Money back 8,50 EUR on card *4321', at('12:00', '02')], 'Hat', 'refund', 850)
    await send(sender, ['Balance', 'Your balance is 88,00 EUR', at('13:00', '02')])
    const muted = last()
    const path = `/../capture-templates/${muted.template_id}/ignore`
    await post(ignore, path, { recommendationId: muted.rec_id }, { id: muted.template_id })
    await send(sender, ['Balance', 'Your balance is 77,00 EUR', at('14:00', '02')])
    await send(sender, ['Hello', 'Nothing to pay today', at('15:00', '02')])
    await send(sender, ['Card payment', PAID('Waiting Shop', '12,00'), at('10:00')])
    await send(sender, ['Hold', 'We hold 33,00 EUR on card *9999 until Friday', at('11:00')])
  }

  const named = () => [
    ...sql<{ id: string; name: string }>('SELECT id, occurred_at AS name FROM recommendations'),
    ...sql<{ id: string; name: string }>('SELECT template_id AS id, skeleton AS name FROM capture_templates'),
  ]
  /** As text, with each random id as what it stands for, so two histories can be compared. */
  const told = (value: unknown) =>
    named().reduce((text, { id, name }) => text.replaceAll(id, name), JSON.stringify(value))
  const waiting = async () =>
    (await captures.listOpenRecommendations(OWNER, 50)).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))

  return {
    db,
    send,
    accountId,
    history,
    waiting,
    captures,
    move: async () => {
      const { move, left } = await planMove(db, ASK)
      await applyMove(db, move)
      return left
    },
    settings: async () => ({
      cards: await captures.listCards(OWNER),
      muted: await captures.listIgnoredTemplates(OWNER),
      banks: (await captureStatus(captures, OWNER, undefined, {}, new Date(NOW))).sources,
    }),
    marks: () =>
      sql<Record<string, unknown>>(
        'SELECT occurred_at, source, shape_id, grouped FROM capture_events ORDER BY occurred_at, body',
      ),
    told,
  }
}
type Bank = Awaited<ReturnType<typeof bank>>

let moved: Bank
let always: Bank

beforeEach(async () => {
  pinClock('2026-11-03')
  moved = await bank('typed')
  always = await bank('app')
  await moved.history()
  await always.history()
})
afterEach(() => void vi.useRealTimers())

describe('a bank moved to its app’s name', () => {
  /**
   * The shop of a wording's first message is known nowhere once the payment is added: the wording had yet to learn where
   * the shop sits. That message keeps its old mark, and meets its wording by the wording's id.
   */
  it('holds the marks the Worker would have written under that name, but for the first of a taught wording', async () => {
    expect(await moved.move()).toEqual({ messages: 1, noWording: 0 })
    const [first, ...rest] = moved.marks()
    const [firstAlways, ...restAlways] = always.marks()
    expect(rest).toEqual(restAlways)
    expect({ ...first!, shape_id: null }).toEqual({ ...firstAlways!, shape_id: null })
  })

  it('is listed once in Settings, with its card and its muted wording', async () => {
    await moved.move()
    const { cards, muted, banks } = await moved.settings()
    expect(cards).toMatchObject([{ source: 'northcards', digits: '4321', accountId: moved.accountId }])
    expect(muted).toMatchObject([{ source: 'northcards', skeleton: 'balance your balance is <N> <C>', seen: 2 }])
    expect(banks).toMatchObject([{ source: 'northcards', received: 10, diagnostics: { open: 2, muted: 1 } }])
    expect(moved.told(await moved.settings())).toBe(always.told(await always.settings()))
  })

  it('keeps what waits as it was, and the card question is answered under the new word', async () => {
    const before = await moved.waiting()
    await moved.move()
    const after = await moved.waiting()
    expect(after).toEqual(before.map((r) => ({ ...r, card: { ...r.card, source: 'northcards' } })))
    expect(after.map((r) => r.accountId)).toEqual([moved.accountId, null])
    await moved.captures.linkCard(OWNER, {
      source: 'northcards',
      digitsKind: 'card',
      digits: '9999',
      accountId: moved.accountId,
    })
    expect((await moved.waiting()).map((r) => r.accountId)).toEqual([moved.accountId, moved.accountId])
  })

  /** What a new message does: what the Worker says, how many wait after it, and how many are asked about. */
  it.each<[string, Push, string, number, number]>([
    ['a payment at a new shop', ['Card payment', PAID('New Shop', '5,00'), at('12:00')], 'stored', 3, 0],
    ['a payment at a known shop', ['Card payment', PAID('Corner Kiosk', '6,00'), at('12:00')], 'stored', 3, 0],
    ['a refund', ['Returned', 'Money back 7,00 EUR on card *4321', at('12:00')], 'stored', 3, 0],
    ['a muted wording', ['Balance', 'Your balance is 66,00 EUR', at('12:00')], 'ignored-shape', 2, 0],
    [
      'the price of an added one, same wording',
      ['Card payment', PAID('New Shop', '20,00'), at('12:00')],
      'stored',
      3,
      0,
    ],
    [
      'the price of an added one, other words',
      ['Hold', 'We hold 20,00 EUR on card *4321 until Friday', at('12:00')],
      'stored',
      3,
      1,
    ],
    [
      'the price of a waiting one, same wording',
      ['Card payment', PAID('Other Shop', '12,00'), at('12:00')],
      'stored',
      3,
      0,
    ],
    [
      'the price of a waiting one, other words',
      ['Hold', 'We hold 12,00 EUR on card *4321 until Friday', at('12:00')],
      'stored',
      3,
      2,
    ],
    [
      'a waiting one a minute later, same wording',
      ['Card payment', PAID('Waiting Shop', '12,00'), at('10:01')],
      'stored',
      3,
      0,
    ],
    [
      'a waiting one a minute later, other words',
      ['Hold', 'We hold 12,00 EUR on card *4321 until Friday', at('10:01')],
      'grouped',
      2,
      0,
    ],
    ['a wording never seen', ['Fee', 'A yearly fee of 3,00 EUR was charged', at('12:00')], 'stored', 3, 0],
  ])('does with %s what a bank that always had the name does', async (_name, push, reason, open, asked) => {
    await moved.move()
    expect(await moved.send('app', push)).toBe(reason)
    const list = await moved.waiting()
    expect(list).toHaveLength(open)
    expect(list.filter((r) => r.samePayment)).toHaveLength(asked)
    expect(await always.send('app', push)).toBe(reason)
    expect(moved.told(list)).toBe(always.told(await always.waiting()))
    expect(moved.told(await moved.settings())).toBe(always.told(await always.settings()))
  })

  it.each<[string, Push, object]>([
    [
      'a payment',
      ['Card payment', PAID('New Shop', '5,00'), at('12:00')],
      { merchantRaw: 'New Shop', suggestion: { type: 'expense', reasons: [] } },
    ],
    [
      'a refund',
      ['Returned', 'Money back 7,00 EUR on card *4321', at('12:00')],
      { suggestion: { type: 'refund', reasons: [] } },
    ],
  ])('gives %s its account, shop and type with nothing asked', async (_name, push, expected) => {
    await moved.move()
    await moved.send('app', push)
    expect((await moved.waiting()).at(-1)).toMatchObject({ accountId: moved.accountId, samePayment: null, ...expected })
  })

  it('a shortcut that still sends the old word starts from nothing', async () => {
    await moved.move()
    await moved.send('typed', ['Card payment', PAID('New Shop', '5,00'), at('12:00')])
    await moved.send('typed', ['Balance', 'Your balance is 66,00 EUR', at('13:00')])
    expect((await moved.waiting()).slice(-2)).toMatchObject([
      { accountId: null, merchantRaw: PAID('New Shop', '5,00') },
      { merchantRaw: 'Your balance is 66,00 EUR' },
    ])
  })

  it('a message that came before the move is stored again if its shortcut sends it again', async () => {
    const push: Push = ['Card payment', PAID('Waiting Shop', '12,00'), at('10:00')]
    expect(await moved.send('typed', push)).toBe('replay')
    await moved.move()
    expect(await moved.send('typed', push)).toBe('grouped')
    expect(await moved.send('app', push)).toBe('stored')
  })
})
