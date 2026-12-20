// @vitest-environment node
/**
 * What a decided payment keeps of the bank's notification, end to end: the same invented story runs twice, once as the
 * app is and once with every statement that clears a decided payment's message, numbers and card digits made to keep
 * them. Everything the list, "Same payment?", card bills and learning read must come out the same in both; only the
 * cleared columns differ. People, shops, wordings and amounts are invented.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import { EVENT_NUMBERS_SET } from '#functions/_shared/capture/captureEventsSql.ts'
import { RECORD_OUTCOME_SQL } from '#functions/_shared/capture/captureLearningSql.ts'
import { FORGET_DECIDED_MESSAGE_SQL } from '#functions/_shared/capture/captureRecommendationsSql.ts'
import { CARD_BILL_FORGET_MESSAGE_SQL, CARD_BILL_OUTCOME_SQL } from '#functions/_shared/capture/captureCardBillsSql.ts'
import { JOIN_DECIDED_SQL, SAME_FORGET_MESSAGE_SQL } from '#functions/_shared/capture/captureSameSql.ts'
import { onRequestPost as postTransaction } from '../expenses/transactions/index'
import { onRequestGet as status } from '../capture-status/index'
import { onRequestPost as ignore } from '../capture-templates/[id]/ignore'
import { onRequestPost as submit } from './[id]/submit'
import { onRequestPost as dismiss } from './[id]/dismiss'
import { onRequestPost as link } from './[id]/link'
import { onRequestPost as same } from './[id]/same'
import { onRequestPost as cardBill } from './[id]/card-bill'

const CLEARED_NUMBERS = new RegExp(`,\\s*${EVENT_NUMBERS_SET}`)

/** The statements of this rule, made to keep everything: the app as it was before it. */
function keepingEverything(
  d1: D1Database,
  rewritten: Set<string>,
): D1Database {
  const keep = (sql: string) => {
    const kept = sql.replace(CLEARED_NUMBERS, '').replace('SET merchant_raw = NULL', 'SET merchant_raw = merchant_raw')
    if (kept !== sql) rewritten.add(sql)
    return kept
  }
  return {
    prepare: (sql: string) => d1.prepare(keep(sql)),
    batch: (statements: D1PreparedStatement[]) => d1.batch(statements),
  } as unknown as D1Database
}

const CARD = (
  amount: string,
  shop: string,
) => ['Compra con tarjeta', `Has pagado ${amount} EUR en ${shop} con tu tarjeta *4321`] as const
const ACCOUNT_CHARGE = (amount: string) =>
  ['Movimiento en cuenta', `Cargo de ${amount} EUR en la cuenta **0042`] as const
const GYM = ['Pago en comercio', 'Cargo de 33,00 EUR en Gimnasio Roca'] as const
const RENT = ['Transferencia realizada', 'Has enviado 650,00 EUR a Marta Ficticia. Concepto: alquiler'] as const

interface Run {
  w: CardBillWorld
  /** The list as the screen reads it after every step. */
  lists: string[]
  /** Each step's payment, by name. */
  ids: Record<string, string>
  answers: number[]
  status: unknown
}

/** The story: every way a payment is decided, and a few that stay waiting. */
async function story(keep: boolean): Promise<Run & { rewritten: Set<string> }> {
  let n = 0
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-01T00:00:00Z'))
  const sqlite = migratedDatabase()
  const rewritten = new Set<string>()
  const d1 = sqliteD1(sqlite, newStats())
  const w = await cardBillWorld(sqlite, keep ? keepingEverything(d1, rewritten) : d1)
  const current = await w.account('Ejemplo Current', 'immediate')
  const nimbus = await w.account('Nimbus Rewards', 'deferred')
  await w.spend(nimbus, '2027-02', 41_230)
  const run: Run = { w, lists: [], ids: {}, answers: [], status: null }
  let minute = 0
  const step = async (at: string) => {
    vi.setSystemTime(new Date(Date.parse(at) + 120_000 + minute++ * 1000))
    run.lists.push(JSON.stringify(await w.listed()))
  }
  /** Sends a push at `at`, whatever time a helper wrote as a third item. */
  const push = async (
    name: string,
    [title, body]: readonly [string, string, ...string[]],
    at: string,
  ) => {
    run.ids[name] = (await w.push(title, body, at))!
    expect(run.ids[name], name).toBeTruthy()
    await step(at)
    return run.ids[name]
  }
  const call = async (
    handler: typeof submit,
    action: string,
    id: string,
    body: unknown = {},
  ) => {
    const response = await w.world.call(handler, {
      method: 'POST',
      path: `/../recommendations/${id}/${action}`,
      params: { id },
      body,
    })
    run.answers.push(response.status)
    run.lists.push(JSON.stringify(await w.listed()))
    return response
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
    id: string,
    description: string,
    amountCents: number,
    date: string,
    type = 'expense',
  ) => call(submit, 'submit', id, { ...entry(description, amountCents, date, type), allowDuplicate: true })
  const typed = async (
    description: string,
    amountCents: number,
    date: string,
  ) => {
    const body = entry(description, amountCents, date)
    const response = await w.world.call(postTransaction, { method: 'POST', path: '/transactions', body })
    return (await response.json<{ id: number }>()).id
  }
  /** "Yes, same" as the screen sends it, for the one question the list asks about `id`. */
  const yes = async (id: string) => {
    const list = await w.listed()
    const row = list.find((r) => r.id === id && r.samePayment?.stays === 'other')
    expect(row, `a question about ${id}`).toBeTruthy()
    const { other } = row!.samePayment!
    const seen = { amountCents: (row!.suggestion?.amountCents ?? row!.amountCents)!, text: row!.merchantRaw }
    const body =
      'entry' in other
        ? { entry: other.entry.transactionId, seen: { ...seen, otherText: other.entry.description } }
        : {
            payment: other.payment,
            seen: { ...seen, otherText: list.find((r) => r.id === other.payment)!.merchantRaw },
          }
    return call(same, 'same', id, body)
  }

  /** What an older Worker wrote: the account's digits, which today's never does. */
  const olderWorker = (id: string) =>
    sqlite.prepare("UPDATE capture_events SET account_digits = '0042' WHERE rec_id = ?").run(id)

  // A card wording: its first push keeps the whole message, later ones the shop's name once the wording shows it.
  olderWorker(await push('first', CARD('12,40', 'Panaderia Sol'), '2027-03-01T09:00:00+01:00'))
  await add(run.ids.first!, 'Bread', 1240, '2027-03-01')
  await call(dismiss, 'dismiss', await push('second', CARD('8,15', 'Kiosko Luna'), '2027-03-01T11:00:00+01:00'))
  await add(
    await push('named', CARD('23,70', 'Libreria Norte'), '2027-03-02T09:00:00+01:00'),
    'Books',
    2370,
    '2027-03-02',
  )
  // The name learned from the decided payment, read for a later one.
  await add(
    await push('again', CARD('31,90', 'Libreria Norte'), '2027-03-02T12:00:00+01:00'),
    'Books',
    3190,
    '2027-03-02',
  )
  // Linked to a row typed by hand.
  const cinema = await typed('Cinema', 950, '2027-03-03')
  await call(link, 'link', await push('linked', CARD('9,50', 'Cine Mar'), '2027-03-03T20:00:00+01:00'), {
    transactionId: cinema,
  })
  // The amount only in the title, so the whole message reads as a name.
  await call(
    dismiss,
    'dismiss',
    await push('title', ['Cargo de 18,20 EUR', 'Corner Cafe. Saldo 1834,20'], '2027-03-04T09:00:00+01:00'),
  )
  // A low balance: the balance is the amount, and stays as one.
  await call(
    dismiss,
    'dismiss',
    await push('balance', ['Saldo bajo', 'Tu saldo es 41,07 EUR en la cuenta **0042'], '2027-03-05T08:00:00+01:00'),
  )
  // A message that names a person.
  const bizum = ['Bizum recibido', 'Has recibido 20,00 EUR de Ana Ejemplo. Concepto: cena del viernes'] as const
  await add(await push('person', bizum, '2027-03-05T21:00:00+01:00'), 'Dinner share', 2000, '2027-03-05', 'income')
  // Two notices of one payment, joined on arrival.
  await push('joined', CARD('47,30', 'Piscina Azul'), '2027-03-06T10:00:00+01:00')
  await push('joinedToo', ACCOUNT_CHARGE('47,30'), '2027-03-06T10:00:30+01:00')
  await add(run.ids.joined!, 'Swimming', 4730, '2027-03-06')
  // A card's bill, said twice.
  await push('water', announcement('Agua Ejemplo', '3,05', '2027-03-08'), '2027-03-06T09:15:00+01:00')
  const billNamed = await push(
    'billNamed',
    announcement('Liquidacion Mensual', '412,30', '2027-03-09'),
    '2027-03-07T09:15:00+01:00',
  )
  const billCharge = await push(
    'billCharge',
    balanceNotice('412,30', '2027-03-09T07:10:00+01:00'),
    '2027-03-09T07:10:00+01:00',
  )
  olderWorker(billCharge)
  await call(cardBill, 'card-bill', billCharge, {
    accountId: nimbus,
    yearMonth: '2027-02',
    paidOn: '2027-03-09',
    with: [billNamed],
  })
  // "Same payment?" with another waiting payment, which is then added.
  const hold = ['Importe retenido', 'La piscina retiene 25,60 EUR hasta mañana'] as const
  await push('held', hold, '2027-03-10T18:00:00+01:00')
  await push('charged', ACCOUNT_CHARGE('25,60'), '2027-03-11T06:40:00+01:00')
  await yes(run.ids.held!)
  await add(run.ids.charged!, 'Pool', 2560, '2027-03-11')
  // "Same payment?" with a row typed by hand, from the first push of its wording, so the payment holds the message.
  await typed('Gym', 3300, '2027-03-12')
  await yes(await push('gym', GYM, '2027-03-12T19:00:00+01:00'))
  // "Same payment?" with a row added from another notice.
  await add(
    await push('pharmacy', CARD('15,80', 'Farmacia Sur'), '2027-03-13T10:00:00+01:00'),
    'Pharmacy',
    1580,
    '2027-03-13',
  )
  olderWorker(await push('pharmacyToo', ACCOUNT_CHARGE('15,80'), '2027-03-13T16:00:00+01:00'))
  await yes(run.ids.pharmacyToo!)
  // The same message three months running.
  for (const [i, month] of ['03', '04', '05'].entries()) {
    await add(await push(`rent${i}`, RENT, `2027-${month}-01T08:00:00+01:00`), 'Rent', 65_000, `2027-${month}-01`)
  }
  // Muted from the list.
  const offer = await push(
    'muted',
    ['Oferta', 'Te devolvemos 5,00 EUR por tu compra en Tienda Prueba'],
    '2027-05-02T09:00:00+01:00',
  )
  const wording = (
    sqlite.prepare('SELECT template_id FROM capture_events WHERE rec_id = ?').get(offer) as { template_id: string }
  ).template_id
  const muted = await w.world.call(ignore, {
    method: 'POST',
    path: `/../capture-templates/${wording}/ignore`,
    params: { id: wording },
    body: { recommendationId: offer, confirmed: true },
  })
  run.answers.push(muted.status)
  // A decision sent again, and two sent at once.
  await add(run.ids.first!, 'Bread', 1240, '2027-03-01')
  const twice = await push('twice', CARD('6,60', 'Cafe Rio'), '2027-05-03T09:00:00+01:00')
  await Promise.all([add(twice, 'Coffee', 660, '2027-05-03'), call(dismiss, 'dismiss', twice)])
  // Left waiting.
  await push('waiting', CARD('4,20', 'Fruteria Este'), '2027-05-04T09:00:00+01:00')
  await push(
    'waitingFirst',
    ['Recibo domiciliado', 'Cargo de 39,99 EUR de Telefonia Gris en la cuenta **0042'],
    '2027-05-04T10:00:00+01:00',
  )
  run.status = await (await w.world.call(status, { path: '/../capture-status' })).json()
  return { ...run, rewritten }
}

const table = (
  r: Run,
  sql: string,
) => r.w.sqlite.prepare(sql).all() as Array<Record<string, unknown>>
const recs = (r: Run) => table(r, 'SELECT * FROM recommendations ORDER BY id')
const events = (r: Run) => without(table(r, 'SELECT * FROM capture_events ORDER BY id'), 'key_id')
const without = (
  rows: Array<Record<string, unknown>>,
  ...columns: string[]
) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => !columns.includes(k))))

let built: Awaited<ReturnType<typeof story>>
let before: Awaited<ReturnType<typeof story>>

beforeAll(async () => {
  built = await story(false)
  vi.restoreAllMocks()
  vi.useRealTimers()
  before = await story(true)
  vi.restoreAllMocks()
  vi.useRealTimers()
}, 60_000)
afterEach(() => vi.useRealTimers())

describe('the story', () => {
  it('ran every way out, and the control kept what the rule clears', () => {
    expect(built.answers).toEqual(before.answers)
    expect(built.answers.filter((s) => s >= 400)).toEqual([409, 409])
    expect(before.rewritten).toEqual(
      new Set([
        FORGET_DECIDED_MESSAGE_SQL,
        RECORD_OUTCOME_SQL,
        CARD_BILL_OUTCOME_SQL,
        CARD_BILL_FORGET_MESSAGE_SQL,
        SAME_FORGET_MESSAGE_SQL,
        JOIN_DECIDED_SQL,
      ]),
    )
    expect(table(built, 'SELECT grouped FROM capture_events WHERE grouped = 1')).toHaveLength(3)
  })
})

describe('what the screens and learning read', () => {
  it('is the same list after every step', () => {
    expect(built.lists).toHaveLength(before.lists.length)
    built.lists.forEach((list, i) => expect(list, `step ${i}`).toBe(before.lists[i]))
  })

  it('learns the same wordings, names, card bills and answers, and saves the same rows', () => {
    for (const sql of [
      'SELECT * FROM capture_templates ORDER BY template_id',
      'SELECT * FROM capture_merchants ORDER BY key, amount_cents, description',
      'SELECT * FROM capture_card_bills ORDER BY key',
      'SELECT * FROM capture_same_answers ORDER BY item_a, item_b',
      'SELECT * FROM transactions ORDER BY id',
      'SELECT * FROM account_statements ORDER BY account_id, year_month',
    ]) {
      // The database's own clock writes these, a second apart between the two runs at times.
      const rows = (r: Run) => without(table(r, sql), 'created_at', 'updated_at')
      expect(rows(built), sql).toEqual(rows(before))
    }
    expect(table(built, 'SELECT * FROM capture_merchants').length).toBeGreaterThan(0)
    expect(built.status).toEqual(before.status)
  })

  it('differs only in the payments’ copies of the message and the pushes’ numbers and card digits', () => {
    expect(without(recs(built), 'merchant_raw')).toEqual(without(recs(before), 'merchant_raw'))
    expect(without(events(built), 'slots', 'last4', 'account_digits')).toEqual(
      without(events(before), 'slots', 'last4', 'account_digits'),
    )
  })
})

describe('a decided payment', () => {
  const decided = (r: Run) => recs(r).filter((x) => x.state !== 'open')
  const nameOf = (r: Run) =>
    Object.fromEntries(
      Object.entries(r.ids).map(([name, id]) => [name, recs(r).find((x) => x.id === id)!.merchant_raw ?? null]),
    )

  it('keeps a shop’s name the wording found, and no message', () => {
    const kept = Object.fromEntries(
      Object.entries(nameOf(built)).filter(([name]) => decided(built).some((x) => x.id === built.ids[name])),
    )
    expect(kept).toEqual({
      first: null,
      second: 'Kiosko Luna',
      named: 'Libreria Norte',
      again: 'Libreria Norte',
      linked: 'Cine Mar',
      title: null,
      balance: null,
      person: null,
      joined: 'Piscina Azul',
      joinedToo: 'Piscina Azul',
      billNamed: 'Liquidacion Mensual',
      billCharge: null,
      held: null,
      charged: null,
      gym: null,
      pharmacy: 'Farmacia Sur',
      pharmacyToo: null,
      rent0: null,
      rent1: null,
      rent2: null,
      muted: null,
      twice: 'Cafe Rio',
    })
  })

  it('kept the message in the control, so the rule is what removed it', () => {
    const control = nameOf(before)
    expect(control.first).toBe(CARD('12,40', 'Panaderia Sol')[1])
    expect(control.title).toBe('Corner Cafe. Saldo 1834,20')
    expect(control.person).toContain('Ana Ejemplo')
    expect(control.gym).toBe(GYM[1])
    expect([control.rent0, control.rent1, control.rent2]).toEqual([RENT[1], RENT[1], RENT[1]])
  })

  it('keeps its amount, a low balance’s too', () => {
    expect(recs(built).find((x) => x.id === built.ids.balance)).toMatchObject({
      amount_cents: 4107,
      state: 'dismissed',
    })
    expect(decided(built).every((x) => x.amount_cents !== null)).toBe(true)
  })

  it('keeps none of its pushes’ numbers or card digits, joined pushes included', () => {
    const done = new Set(decided(built).map((x) => x.id))
    const ofDecided = events(built).filter((e) => done.has(e.rec_id as string))
    expect(ofDecided.length).toBeGreaterThan(20)
    expect(ofDecided.filter((e) => e.slots !== null || e.last4 !== null || e.account_digits !== null)).toEqual([])
    const control = events(before).filter((e) => done.has(e.rec_id as string))
    expect(control.filter((e) => e.last4 !== null).length).toBeGreaterThan(10)
    // Added, a card bill and a notice joined to an added row: each way out clears what an older Worker wrote.
    expect(control.filter((e) => e.account_digits !== null)).toHaveLength(3)
  })
})

describe('a waiting payment', () => {
  it('keeps its message, numbers and card digits', () => {
    const open = new Set(
      recs(built)
        .filter((x) => x.state === 'open')
        .map((x) => x.id),
    )
    expect([...open].sort()).toEqual([built.ids.water, built.ids.waiting, built.ids.waitingFirst].sort())
    const ofOpen = events(built).filter((e) => open.has(e.rec_id as string))
    expect(ofOpen.every((e) => e.slots !== null)).toBe(true)
    expect(ofOpen.filter((e) => e.last4 !== null)).toHaveLength(3)
    // The March announcement still waiting keeps its text too: only the daily clean-up takes it, 60 days on.
    expect(ofOpen.filter((e) => e.body !== null).map((e) => e.rec_id)).toEqual([
      built.ids.water,
      built.ids.waiting,
      built.ids.waitingFirst,
    ])
    expect(recs(built).find((x) => x.id === built.ids.waitingFirst)!.merchant_raw).toBe(
      'Cargo de 39,99 EUR de Telefonia Gris en la cuenta **0042',
    )
  })

  it('stored only the amount of its numbers, and where the card was', () => {
    const slots = JSON.parse(
      (events(built).find((e) => e.rec_id === built.ids.waiting)!.slots as string) ?? '[]',
    ) as Array<Record<string, unknown>>
    expect(slots.map((s) => [s.kind, s.currency ?? null, 'digits' in s])).toEqual([
      ['number', 'EUR', false],
      ['masked-digits', null, false],
    ])
  })
})

it('clears a long message that holds characters outside the basic plane, and keeps none cut in half', async () => {
  const sqlite = migratedDatabase()
  const w = await cardBillWorld(sqlite, sqliteD1(sqlite, newStats()))
  const body = `🛒 ${'Compra en el mercado del barrio '.repeat(8)}por 12,50 EUR${' 🛒'.repeat(200)}`
  const id = (await w.push('Compra', body, '2027-03-01T09:00:00+01:00'))!
  const description = () =>
    (sqlite.prepare('SELECT merchant_raw FROM recommendations WHERE id = ?').get(id) as { merchant_raw: string | null })
      .merchant_raw
  const stored = (sqlite.prepare('SELECT body FROM capture_events WHERE rec_id = ?').get(id) as { body: string }).body
  expect(Array.from(description()!)).toHaveLength(200)
  expect(Array.from(stored)).toHaveLength(500)
  expect(stored).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)

  const response = await w.world.call(dismiss, {
    method: 'POST',
    path: `/../recommendations/${id}/dismiss`,
    params: { id },
    body: {},
  })

  expect(response.status).toBe(200)
  expect(description()).toBeNull()
})
