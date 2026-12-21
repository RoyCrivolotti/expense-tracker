// @vitest-environment node
/**
 * Payments left waiting past 60 days, end to end: one invented story runs twice, once with the daily clean-up at 04:00
 * UTC every day and once with none, and every payment is decided 65 days after it arrived. The list may differ only in
 * the message and in a description that was the message; everything the person is offered and everything Keel learns
 * must come out the same. People, shops, wordings and amounts are invented.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import { clearOldCaptureText } from '#functions/_shared/captureSweep.ts'
import { onRequestPost as postTransaction } from '../expenses/transactions/index'
import { onRequestPost as submit } from './[id]/submit'
import { onRequestPost as dismiss } from './[id]/dismiss'
import { onRequestPost as same } from './[id]/same'
import { onRequestPost as cardBill } from './[id]/card-bill'

const DAY = 24 * 60 * 60 * 1000
const CARD = (
  amount: string,
  shop: string,
) => ['Compra con tarjeta', `Has pagado ${amount} EUR en ${shop} con tu tarjeta *4321`] as const
const ACCOUNT_CHARGE = (amount: string) =>
  ['Movimiento en cuenta', `Cargo de ${amount} EUR en la cuenta **0042`] as const

interface Run {
  w: CardBillWorld
  /** The list as the screen reads it at each moment, by name. */
  lists: Record<string, Recommendation[]>
  ids: Record<string, string>
  answers: number[]
  /** What each daily run logged. */
  logs: string[]
}

async function story(sweeping: boolean): Promise<Run> {
  let n = 0
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-01T00:00:00Z'))
  const sqlite = migratedDatabase()
  const w = await cardBillWorld(sqlite, sqliteD1(sqlite, newStats()))
  const current = await w.account('Ejemplo Current', 'immediate')
  const nimbus = await w.account('Nimbus Rewards', 'deferred')
  await w.spend(nimbus, '2027-02', 41_230)
  const run: Run = { w, lists: {}, ids: {}, answers: [], logs: [] }
  let swept = Date.parse('2027-03-01T04:00:00Z')
  /** Moves the clock to `at`, running the daily clean-up at every 04:00 UTC on the way. */
  const until = async (at: string) => {
    for (; swept <= Date.parse(at); swept += DAY) {
      vi.setSystemTime(new Date(swept))
      if (sweeping) run.logs.push(await clearOldCaptureText(w.world.env.DB, new Date(swept)))
    }
    vi.setSystemTime(new Date(at))
  }
  const push = async (
    name: string,
    [title, body]: readonly [string, string, ...string[]],
    at: string,
  ) => {
    await until(at)
    run.ids[name] = (await w.push(title, body, at))!
    expect(run.ids[name], name).toBeTruthy()
  }
  const look = async (name: string) => {
    run.lists[name] = await w.listed()
  }
  const call = async (
    handler: typeof submit,
    action: string,
    name: string,
    body: unknown = {},
  ) => {
    const id = run.ids[name]!
    const response = await w.world.call(handler, {
      method: 'POST',
      path: `/../recommendations/${id}/${action}`,
      params: { id },
      body,
    })
    run.answers.push(response.status)
    await look(`after ${action} ${name}`)
  }
  const entry = (
    description: string,
    amountCents: number,
    date: string,
    type = 'expense',
  ) => ({
    date,
    budgetMonth: date.slice(0, 7),
    description,
    accountId: current,
    categoryId: 1,
    type,
    amountCents,
    cancelled: false,
  })
  const add = (
    name: string,
    description: string,
    amountCents: number,
    date: string,
    type = 'expense',
  ) => call(submit, 'submit', name, { ...entry(description, amountCents, date, type), allowDuplicate: true })
  /** "Yes, same" as the screen sends it, with the texts it was shown. */
  const yes = async (name: string) => {
    const list = await w.listed()
    const row = list.find((r) => r.id === run.ids[name] && r.samePayment?.stays === 'other')
    expect(row, `a question about ${name}`).toBeTruthy()
    const { other } = row!.samePayment!
    const seen = { amountCents: (row!.suggestion?.amountCents ?? row!.amountCents)!, text: row!.merchantRaw }
    const body =
      'entry' in other
        ? { entry: other.entry.transactionId, seen: { ...seen, otherText: other.entry.description } }
        : {
            payment: other.payment,
            seen: { ...seen, otherText: list.find((r) => r.id === other.payment)!.merchantRaw },
          }
    await call(same, 'same', name, body)
  }

  // March: a card wording's first push (the whole message), then its second (the shop's name), and some of every kind.
  await push('first', CARD('12,40', 'Panaderia Sol'), '2027-03-01T09:00:00+01:00')
  await push('named', CARD('23,70', 'Libreria Norte'), '2027-03-02T09:00:00+01:00')
  await push(
    'person',
    ['Bizum recibido', 'Has recibido 20,00 EUR de Ana Ejemplo. Concepto: cena'],
    '2027-03-02T21:00:00+01:00',
  )
  await push('balance', ['Saldo bajo', 'Tu saldo es 41,07 EUR en la cuenta **0042'], '2027-03-03T08:00:00+01:00')
  await push('title', ['Cargo de 18,20 EUR', 'Corner Cafe. Saldo 1834,20'], '2027-03-03T12:00:00+01:00')
  await push('joined', CARD('47,30', 'Piscina Azul'), '2027-03-04T10:00:00+01:00')
  await push('joinedToo', ACCOUNT_CHARGE('47,30'), '2027-03-04T10:00:30+01:00')
  await push('water', announcement('Agua Ejemplo', '3,05', '2027-03-08'), '2027-03-06T09:15:00+01:00')
  await push('billNamed', announcement('Liquidacion Mensual', '412,30', '2027-03-09'), '2027-03-07T09:15:00+01:00')
  await push('billCharge', balanceNotice('412,30', '2027-03-09T07:10:00+01:00'), '2027-03-09T07:10:00+01:00')
  await push('held', ['Importe retenido', 'La piscina retiene 25,60 EUR hasta mañana'], '2027-03-10T18:00:00+01:00')
  await push('charged', ACCOUNT_CHARGE('25,60'), '2027-03-11T06:40:00+01:00')
  await until('2027-03-12T09:00:00Z')
  await w.world.call(postTransaction, {
    method: 'POST',
    path: '/transactions',
    body: entry('Gym', 3300, '2027-03-12'),
  })
  await push('gym', ['Pago en comercio', 'Cargo de 33,00 EUR en Gimnasio Roca'], '2027-03-12T19:00:00+01:00')

  // The days around the 60th of the first push, then the 65th of the last.
  for (const day of ['2027-04-29T12:00:00Z', '2027-04-30T12:00:00Z', '2027-05-01T12:00:00Z', '2027-05-16T12:00:00Z']) {
    await until(day)
    await look(day)
  }

  // Every payment decided 65 days late, each way out.
  await add('first', 'Bread', 1240, '2027-03-01')
  await add('named', 'Books', 2370, '2027-03-02')
  await add('person', 'Dinner share', 2000, '2027-03-02', 'income')
  await call(dismiss, 'dismiss', 'balance')
  await call(dismiss, 'dismiss', 'title')
  await add('joined', 'Swimming', 4730, '2027-03-04')
  await call(dismiss, 'dismiss', 'water')
  await call(cardBill, 'card-bill', 'billCharge', {
    accountId: nimbus,
    yearMonth: '2027-02',
    paidOn: '2027-03-09',
    with: [run.ids.billNamed],
  })
  await yes('held')
  await add('charged', 'Pool', 2560, '2027-03-11')
  await yes('gym')

  // What was learned, read by the next pushes of the same wordings.
  await push('nextCard', CARD('9,90', 'Libreria Norte'), '2027-05-17T09:00:00+01:00')
  await push(
    'nextPerson',
    ['Bizum recibido', 'Has recibido 20,00 EUR de Ana Ejemplo. Concepto: cena'],
    '2027-05-17T21:00:00+01:00',
  )
  await push('nextGym', ['Pago en comercio', 'Cargo de 33,00 EUR en Gimnasio Roca'], '2027-05-18T19:00:00+01:00')
  await until('2027-05-19T12:00:00Z')
  await look('the next pushes')
  return run
}

const table = (
  r: Run,
  sql: string,
) => r.w.sqlite.prepare(sql).all() as Array<Record<string, unknown>>
/** Whether a description is the start of the payment's message rather than a shop's name. */
const isMessage = (x: Recommendation) =>
  x.message != null && x.merchantRaw === Array.from(x.message).slice(0, 200).join('')
/** What the list shows but the message, and the description and whether it is a name where it was the message. */
const shown = (list: Recommendation[]) =>
  list.map(({ message: _message, merchantRaw, named, ...rest }) => ({
    ...rest,
    text: merchantRaw === null ? null : { merchantRaw, named },
  }))

const stamped = (rows: Array<Record<string, unknown>>) =>
  rows.map(({ created_at: _created, updated_at: _updated, ...row }) => row)

let swept: Run
let kept: Run

beforeAll(async () => {
  swept = await story(true)
  vi.restoreAllMocks()
  vi.useRealTimers()
  kept = await story(false)
  vi.restoreAllMocks()
  vi.useRealTimers()
}, 60_000)
afterEach(() => vi.useRealTimers())

describe('a payment waiting past 60 days', () => {
  it('keeps its message on the 59th day, the same as with no clean-up', () => {
    expect(swept.lists['2027-04-29T12:00:00Z']).toEqual(kept.lists['2027-04-29T12:00:00Z'])
  })

  it('loses its message from the run after its 60th day, and keeps its amount, day, card and a shop’s name', () => {
    const at = (
      r: Run,
      day: string,
    ) => Object.fromEntries(r.lists[day]!.map((x) => [x.id, x]))
    const first = swept.ids.first!
    expect(at(swept, '2027-04-30T12:00:00Z')[first]!.message).not.toBeNull()
    expect(at(swept, '2027-05-01T12:00:00Z')[first]!.message).toBeNull()
    const late = Object.values(at(swept, '2027-05-16T12:00:00Z'))
    expect(late.map((x) => x.message)).toEqual(late.map(() => null))
    const before = at(kept, '2027-05-16T12:00:00Z')
    for (const x of late) {
      expect([x.amountCents, x.localDate, x.occurredAt, x.card]).toEqual([
        before[x.id]!.amountCents,
        before[x.id]!.localDate,
        before[x.id]!.occurredAt,
        before[x.id]!.card,
      ])
      // A shop's name stays; a description that was the message goes, with the person's name in it.
      expect(x.merchantRaw).toBe(isMessage(before[x.id]!) ? null : before[x.id]!.merchantRaw)
    }
    expect(before[swept.ids.named!]!.named).toBe(true)
    expect(before[swept.ids.person!]!.merchantRaw).toContain('Ana Ejemplo')
    expect(late.find((x) => x.id === swept.ids.person)!.merchantRaw).toBeNull()
    // A low balance keeps the balance as its amount.
    expect(late.find((x) => x.id === swept.ids.balance)!.amountCents).toBe(4107)
  })

  it('is offered the same everything else: suggestion, account, card bill, “Same payment?”, wording to mute', () => {
    for (const day of Object.keys(kept.lists)) {
      const gone = new Set(swept.lists[day]!.filter((x) => x.message === null).map((x) => x.id))
      const expected = kept.lists[day]!.map((x) =>
        gone.has(x.id) && isMessage(x) ? { ...x, merchantRaw: null, named: false } : x,
      )
      expect(shown(swept.lists[day]!), day).toEqual(shown(expected))
    }
    // The review's odd case: an amount only in the title makes the message read as a name, and it goes all the same.
    const title = kept.lists['2027-05-16T12:00:00Z']!.find((x) => x.id === kept.ids.title)!
    expect([title.named, isMessage(title)]).toEqual([true, true])
  })
})

describe('deciding it 65 days late', () => {
  it('takes every way out the same', () => {
    expect(swept.answers).toEqual(kept.answers)
    expect(swept.answers.every((status) => status < 300)).toBe(true)
  })

  it('learns the same wordings, names, card bills and answers, and saves the same rows', () => {
    for (const sql of [
      'SELECT * FROM capture_templates ORDER BY template_id',
      'SELECT * FROM capture_merchants ORDER BY key, amount_cents, description',
      'SELECT * FROM capture_card_bills ORDER BY key',
      'SELECT * FROM capture_same_answers ORDER BY item_a, item_b',
      'SELECT * FROM transactions ORDER BY id',
      'SELECT * FROM account_statements ORDER BY account_id, year_month',
      'SELECT id, rec_id, grouped, outcome, template_id, amount_cents, amount_minus FROM capture_events ORDER BY id',
      'SELECT id, state, txn_id, account_id, amount_cents, suggested_type, decided_at FROM recommendations ORDER BY id',
    ])
      // Less the two columns SQLite stamps from its own clock, which the faked one does not reach: the two runs are a
      // second apart at times.
      expect(stamped(table(swept, sql)), sql).toEqual(stamped(table(kept, sql)))
  })

  it('leaves the same names on decided payments as deciding in time does, and no text or numbers', () => {
    const decided = (r: Run) =>
      table(r, "SELECT id, merchant_raw FROM recommendations WHERE state <> 'open' ORDER BY id")
    expect(decided(swept)).toEqual(decided(kept))
    expect(JSON.stringify(decided(swept))).not.toContain('Ana Ejemplo')
    const words = (r: Run) =>
      table(
        r,
        `SELECT e.body, e.body_excerpt, e.merchant_raw, e.slots, e.last4, e.account_digits
         FROM capture_events e JOIN recommendations r ON r.id = e.rec_id WHERE r.state <> 'open'`,
      )
    expect(words(swept).filter((e) => Object.values(e).some((v) => v !== null))).toEqual([])
  })

  it('then suggests the next pushes of the same wordings the same way', () => {
    expect(swept.lists['the next pushes']).toEqual(kept.lists['the next pushes'])
    expect(swept.lists['the next pushes']!.length).toBe(3)
  })

  it('ran the clean-up each day, and it cleared something only once a push was over 60 days', () => {
    expect(swept.logs.length).toBeGreaterThan(75)
    const busy = swept.logs
      .map((line, day) => [day, line] as const)
      .filter(([, line]) => !/^capture: 0 message\(s\) forgotten, 0 notification text\(s\) blanked/.test(line))
    // The first push arrived at 08:01 UTC on 1 March: its 60 days are over after the run of 30 April.
    expect(busy[0]![0]).toBe(61)
  })
})
