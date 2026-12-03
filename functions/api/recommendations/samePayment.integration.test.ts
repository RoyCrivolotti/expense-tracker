// @vitest-environment node
/**
 * "Same payment?" end to end: pushes through the real capture Worker, then the list and the two answers through the real
 * middleware and routes. Merchants, wordings and amounts are invented.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import { purgeOwnerData } from '#functions/_shared/ownerDataPurge.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import { onRequestPost as postTransaction } from '../expenses/transactions/index'
import { onRequestDelete as deleteTransaction } from '../expenses/transactions/[id]'
import { onRequestGet as status } from '../capture-status/index'
import { onRequestGet as list } from './index'
import { onRequestPost as dismiss } from './[id]/dismiss'
import { onRequestPost as submit } from './[id]/submit'
import { onRequestPost as yes } from './[id]/same'
import { onRequestPost as no } from './[id]/different'

let w: CardBillWorld
let current: number
let database: ReturnType<typeof migratedDatabase>

async function worldAt(through?: string) {
  database = migratedDatabase(through)
  w = await cardBillWorld(database, sqliteD1(database, newStats()))
  current = await w.account('Ejemplo Current', 'immediate')
}
beforeEach(() => worldAt())

const all = <T>(
  sql: string,
  ...params: Array<string | number>
) => w.sqlite.prepare(sql).all(...params) as T[]
const stateOf = (id: string) => all<{ state: string }>('SELECT state FROM recommendations WHERE id = ?', id)[0]!.state
const pushesOf = (id: string) =>
  all<{ grouped: number; outcome: string | null; text: number }>(
    'SELECT grouped, outcome, body IS NOT NULL AS text FROM capture_events WHERE rec_id = ? ORDER BY grouped, received_at',
    id,
  )
const learned = () => [
  all('SELECT template_id, accepts, ignored_at FROM capture_templates ORDER BY template_id'),
  all('SELECT * FROM capture_merchants'),
]
const answers = () =>
  all<{ same: number }>('SELECT same FROM capture_same_answers ORDER BY answered_at').map((a) => a.same)

const hold = (
  written: string,
  day = '05',
) => w.push('Importe retenido', `La piscina retiene ${written} EUR hasta mañana`, `2027-03-${day}T18:00:00+01:00`)
const charge = (
  written: string,
  day = '06',
) => w.push(...balanceNotice(written, `2027-03-${day}T06:40:00+01:00`))

const entryOf = (
  description: string,
  amountCents: number,
  date = '2027-03-05',
) => ({
  date,
  budgetMonth: date.slice(0, 7),
  description,
  accountId: current,
  categoryId: 1,
  type: 'expense',
  amountCents,
  cancelled: false,
})
async function typed(
  description: string,
  amountCents: number,
) {
  const response = await w.world.call(postTransaction, {
    method: 'POST',
    path: '/transactions',
    body: entryOf(description, amountCents),
  })
  return (await response.json<{ id: number }>()).id
}
async function add(
  id: string,
  description: string,
  amountCents: number,
) {
  const body = { ...entryOf(description, amountCents), allowDuplicate: true }
  const path = `/../recommendations/${id}/submit`
  const response = await w.world.call(submit, { method: 'POST', path, params: { id }, body })
  expect(response.status).toBe(201)
  return (await response.json<{ id: number }>()).id
}
const remove = (id: number) =>
  w.world.call(deleteTransaction, { method: 'DELETE', path: `/transactions/${id}`, params: { id: String(id) } })

interface Told {
  goes: string
  body: {
    payment?: string
    entry?: number
    seen: { amountCents: number; text: string | null; otherText: string | null }
  }
}

/** What a screen would send for the one question of the list. */
async function asked(): Promise<Told> {
  const list = await w.listed()
  const row = list.find((r) => r.samePayment?.stays === 'other')!
  const { other } = row.samePayment!
  const seen = { amountCents: (row.suggestion?.amountCents ?? row.amountCents)!, text: row.merchantRaw }
  if ('entry' in other) {
    return {
      goes: row.id,
      body: { entry: other.entry.transactionId, seen: { ...seen, otherText: other.entry.description } },
    }
  }
  const otherText = list.find((r) => r.id === other.payment)!.merchantRaw
  return { goes: row.id, body: { payment: other.payment, seen: { ...seen, otherText } } }
}
const questions = async () => (await w.listed()).filter((r: Recommendation) => r.samePayment).length

const answer = (
  which: 'same' | 'different',
  id: string,
  body: unknown,
  email = OWNER,
) =>
  w.world.call(which === 'same' ? yes : no, {
    method: 'POST',
    path: `/../recommendations/${id}/${which}`,
    params: { id },
    body,
    email,
  })
const say = async (
  which: 'same' | 'different',
  { goes, body }: Told,
) => (await answer(which, goes, body)).status

describe('"Yes, same" between two waiting payments', () => {
  it('keeps the charge, whose notices are then both, teaches nothing and leaves the revision alone', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const before = [learned(), w.world.token()]
    const question = await asked()
    expect([question.goes, question.body.payment]).toEqual([held, charged])

    expect(await say('same', question)).toBe(200)

    expect([stateOf(held), stateOf(charged)]).toEqual(['dismissed', 'open'])
    expect(pushesOf(charged)).toEqual([
      { grouped: 0, outcome: null, text: 1 },
      { grouped: 1, outcome: null, text: 1 },
    ])
    expect([learned(), w.world.token()]).toEqual(before)
    expect((await w.listed()).map((r) => [r.id, r.samePayment])).toEqual([[charged, null]])
    expect(answers()).toEqual([1])
  })

  it('gives the charge the merchant its announcement named', async () => {
    await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
    await w.push(...announcement('Luz Ficticia', '64,20', '2027-03-06'))
    const charged = (await charge('64,20'))!

    expect(await say('same', await asked())).toBe(200)

    expect((await w.listed()).find((r) => r.id === charged)).toMatchObject({ merchantRaw: 'Luz Ficticia', named: true })
  })

  it('changes nothing the second time', async () => {
    await hold('12,50')
    await charge('12,50')
    const question = await asked()
    expect(await say('same', question)).toBe(200)
    const before = all('SELECT * FROM recommendations ORDER BY id')

    expect(await say('same', question)).toBe(409)

    expect(all('SELECT * FROM recommendations ORDER BY id')).toEqual(before)
    expect(answers()).toEqual([1])
  })
})

describe('"Yes, same" with an entry', () => {
  it('links the payment to an entry typed by hand, and teaches as a link does', async () => {
    const entry = await typed('Swimming', 4730)
    const held = (await hold('47,30'))!

    expect(await say('same', await asked())).toBe(200)

    expect(all('SELECT state, txn_id FROM recommendations WHERE id = ?', held)).toEqual([
      { state: 'submitted', txn_id: entry },
    ])
    expect(pushesOf(held)).toEqual([{ grouped: 0, outcome: 'linked', text: 0 }])
    expect(all('SELECT accepts FROM capture_templates')).toEqual([{ accepts: 1 }])
  })

  it('joins the notice to an entry that came from another one, which stays as it is, and teaches nothing', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const entry = await add(charged, 'Swimming', 4730)
    const rows = () => all('SELECT * FROM transactions')
    const before = [rows(), learned()]
    const question = await asked()
    expect(question).toMatchObject({ goes: held, body: { entry } })

    expect(await say('same', question)).toBe(200)

    expect([rows(), learned()]).toEqual(before)
    expect(stateOf(held)).toBe('dismissed')
    expect(pushesOf(charged)).toMatchObject([{ text: 0 }, { grouped: 1, outcome: 'same', text: 0 }])
  })

  it('asks about no cancelled entry, typed or added', async () => {
    await hold('47,30')
    await typed('Swimming', 4730)
    await hold('12,50')
    await add((await charge('12,50'))!, 'Coffee', 1250)
    expect(await questions()).toBe(2)

    w.sqlite.exec('UPDATE transactions SET cancelled = 1')

    expect(await questions()).toBe(0)
  })

  it('does not bring the payment back when the entry is deleted, nor asks a third notice about it', async () => {
    const held = (await hold('47,30'))!
    const entry = await add((await charge('47,30'))!, 'Swimming', 4730)
    expect(await say('same', await asked())).toBe(200)

    await remove(entry)
    const third = await w.push('Compra', 'Has gastado 47,30 EUR en la piscina', '2027-03-07T09:00:00+01:00')

    expect(stateOf(held)).toBe('dismissed')
    expect((await w.listed()).map((r) => [r.id, r.samePayment])).toEqual([[third, null]])
  })
})

describe('"No, different"', () => {
  it('keeps both, and is remembered once however often it is said', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const before = learned()
    const question = await asked()

    expect([await say('different', question), await say('different', question)]).toEqual([200, 200])

    expect([stateOf(held), stateOf(charged)]).toEqual(['open', 'open'])
    expect([await questions(), answers(), learned()]).toEqual([0, [0], before])
    expect(await say('same', question)).toBe(409)
  })

  it('still holds for a payment that was added since, and for what became one with it', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    expect(await say('different', await asked())).toBe(200)
    await w.push('Compra', 'Has gastado 47,30 EUR en la piscina', '2027-03-06T12:00:00+01:00')
    const second = await asked()
    expect([second.goes, second.body.payment]).not.toContain(held)

    expect(await say('same', second)).toBe(200)
    expect(await questions()).toBe(0)
    await add(charged, 'Swimming', 4730)
    expect(await questions()).toBe(0)
  })
})

describe('an answer is refused, and changes nothing,', () => {
  let question: Told
  let entry: number
  beforeEach(async () => {
    entry = await typed('Swimming', 4730)
    await hold('47,30')
    question = await asked()
  })
  const untouched = () => expect([stateOf(question.goes), answers()]).toEqual(['open', []])

  it.each(['same', 'different'] as const)('when the entry was deleted: %s', async (which) => {
    await remove(entry)
    expect(await say(which, question)).toBe(404)
    untouched()
  })

  it.each([
    ['cancelled', 'cancelled = 1'],
    ['of another amount', 'amount_cents = 4830'],
    ['renamed', "description = 'Rent'"],
    ['money in', "type = 'income'"],
  ])('when the entry is now %s', async (_name, change) => {
    w.sqlite.prepare(`UPDATE transactions SET ${change} WHERE id = ?`).run(entry)
    expect(await say('same', question)).toBe(409)
    untouched()
  })

  it.each([
    ['its text', { text: 'something else' }],
    ['its amount', { amountCents: 4630 }],
  ])('when the person saw another payment: %s', async (_name, seen) => {
    const body = { ...question.body, seen: { ...question.body.seen, ...seen } }
    expect((await answer('same', question.goes, body)).status).toBe(409)
    untouched()
  })

  it('when the payment was decided meanwhile', async () => {
    const params = { id: question.goes }
    const path = `/../recommendations/${question.goes}/dismiss`
    expect((await w.world.call(dismiss, { method: 'POST', path, params, body: {} })).status).toBe(200)
    expect(await say('same', question)).toBe(409)
    expect(answers()).toEqual([])
  })

  it.each([
    ['the entry renamed', "UPDATE transactions SET description = 'Rent'"],
    ['the entry cancelled', 'UPDATE transactions SET cancelled = 1'],
    [
      'another payment answers for it',
      "UPDATE recommendations SET state = 'submitted', txn_id = (SELECT id FROM transactions) WHERE merchant_raw = 'Other'",
    ],
    ['the payment decided', "UPDATE recommendations SET state = 'dismissed'"],
    ['the payment renamed', "UPDATE recommendations SET merchant_raw = 'New name'"],
  ])('when it changed between the read and the write: %s', async (_name, change) => {
    const other = await w.push('Compra', 'Has gastado 8,40 EUR', '2027-03-05T12:00:00+01:00')
    w.sqlite.prepare("UPDATE recommendations SET merchant_raw = 'Other' WHERE id = ?").run(other)
    let done = false
    w.world.intercept((sql) => {
      if (done || !sql.includes('INSERT INTO capture_same_answers')) return
      done = true
      w.sqlite.exec(change)
    })
    expect(await say('same', question)).toBe(409)
    expect(done).toBe(true)
    expect(answers()).toEqual([])
    expect(all('SELECT id FROM recommendations WHERE txn_id IS NOT NULL AND id = ?', question.goes)).toEqual([])
    expect(pushesOf(question.goes)).toMatchObject([{ text: 1 }])
  })

  it('from another person, about either item', async () => {
    expect((await answer('same', question.goes, question.body, OTHER)).status).toBe(404)
    w.sqlite.prepare('UPDATE transactions SET owner = ? WHERE id = ?').run(OTHER, entry)
    expect(await say('same', question)).toBe(404)
    untouched()
  })

  it.each([
    ['nothing', {}],
    ['a list', []],
    ['no seen', { entry: 1 }],
    ['a seen without an amount', { entry: 1, seen: { text: null, otherText: null } }],
    ['a text that is no text', { entry: 1, seen: { amountCents: 1, text: 7, otherText: null } }],
    ['both items', { entry: 1, payment: 'x', seen: { amountCents: 1, text: null, otherText: null } }],
    ['neither', { seen: { amountCents: 1, text: null, otherText: null } }],
    ['an entry that is no id', { entry: -1, seen: { amountCents: 1, text: null, otherText: null } }],
  ])('with a body of %s', async (_name, body) => {
    expect((await answer('same', question.goes, body)).status).toBe(400)
    untouched()
  })
})

describe('of two waiting payments', () => {
  it('the one the question keeps cannot be the one removed, and two unrelated ones are not merged', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const { seen } = (await asked()).body
    const turned = { payment: held, seen: { ...seen, text: seen.otherText, otherText: seen.text } }
    expect((await answer('same', charged, turned)).status).toBe(409)

    const dear = (await charge('99,10', '07'))!
    const texts = new Map((await w.listed()).map((r) => [r.id, r.merchantRaw]))
    const unrelated = { payment: dear, seen: { amountCents: 4730, text: texts.get(held), otherText: texts.get(dear) } }
    expect((await answer('same', held, unrelated)).status).toBe(409)
    expect([stateOf(held), stateOf(charged), stateOf(dear), answers()]).toEqual(['open', 'open', 'open', []])
  })

  it('a missing or decided other is refused', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const { seen } = (await asked()).body
    const gone = '0b0c0d0e-1111-4222-8333-444455556666'
    expect((await answer('same', held, { payment: gone, seen })).status).toBe(404)
    await add(charged, 'Swimming', 4730)
    expect((await answer('same', held, { payment: charged, seen })).status).toBe(409)
    expect(stateOf(held)).toBe('open')
  })

  it('a question about a payment past the end of the page is not listed', async () => {
    await hold('47,30')
    await charge('47,30')
    const page = async (limit: number) =>
      (
        await (
          await w.world.call(list, { path: `/../recommendations?limit=${limit}` })
        ).json<{
          recommendations: Recommendation[]
        }>()
      ).recommendations.map((r) => r.samePayment?.stays)
    expect(await page(1)).toEqual([undefined])
    expect(await page(2)).toEqual(['this', 'other'])
  })

  describe('a card’s bill', () => {
    let question: Told
    beforeEach(async () => {
      await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
      await w.push(...announcement('Nimbus Rewards', '412,30', '2027-03-06'))
      await charge('412,30')
      question = await asked()
    })
    const card = async (name: string) => {
      const id = await w.account(name, 'deferred')
      await w.spend(id, '2027-02', 41_230)
      return id
    }

    it.each([
      ['its sender’s name', () => card('Nimbus Rewards')],
      [
        'an earlier yes',
        async () => {
          const id = await card('Other Card')
          w.sqlite.prepare("INSERT INTO capture_card_bills VALUES (?, 'nimbus rewards', ?, 'yes', 't')").run(OWNER, id)
        },
      ],
    ])('known by %s is listed as one bill told twice, and takes no answer here', async (_name, known) => {
      await known()

      expect(await questions()).toBe(2)
      for (const which of ['same', 'different'] as const) {
        const refused = await answer(which, question.goes, question.body)
        expect([refused.status, await refused.json()]).toEqual([409, expect.objectContaining({ code: 'card-bill' })])
      }
      expect([stateOf(question.goes), stateOf(question.body.payment!), answers()]).toEqual(['open', 'open', []])
    })

    it('suspected from its amount alone is left to the screen', async () => {
      await card('Other Card')

      expect(await questions()).toBe(2)
      expect(await say('same', question)).toBe(200)
    })
  })

  it('a wording silenced meanwhile stays silenced, and its waiting payment can still be answered', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    w.sqlite
      .prepare(
        "UPDATE capture_templates SET ignored_at = 't' WHERE template_id = (SELECT template_id FROM capture_events WHERE rec_id = ?)",
      )
      .run(held)
    const before = learned()

    expect(await say('same', await asked())).toBe(200)

    expect([stateOf(held), stateOf(charged), learned()]).toEqual(['dismissed', 'open', before])
  })
})

const counted = async () =>
  (await (await w.world.call(status, { path: '/../capture-status' })).json<{ samePayment: unknown }>()).samePayment

it('counts each answer, and nothing else', async () => {
  await hold('47,30')
  await charge('47,30')
  expect(await counted()).toEqual({ asked: 0, yes: 0, no: 0 })
  expect(await say('same', await asked())).toBe(200)
  await hold('12,50')
  await charge('12,50')
  expect(await counted()).toEqual({ asked: 1, yes: 1, no: 0 })
  expect(await say('different', await asked())).toBe(200)
  expect(await counted()).toEqual({ asked: 2, yes: 1, no: 1 })
})

describe('on a database stopped at the migration before', () => {
  beforeEach(() => worldAt('0047'))

  it('lists, counts, adds and revokes as before, and answers once the migration is there', async () => {
    const held = (await hold('47,30'))!
    const charged = (await charge('47,30'))!
    const question = await asked()
    expect(await counted()).toEqual({ asked: 0, yes: 0, no: 0 })
    expect(await say('same', question)).toBe(500)
    expect([stateOf(held), stateOf(charged)]).toEqual(['open', 'open'])
    await add(charged, 'Swimming', 4730)

    applyMigration(database, '0048_same_answers.sql')
    expect(await say('same', await asked())).toBe(200)
  })

  it('still deletes a person’s data', async () => {
    await hold('47,30')
    await purgeOwnerData(w.world.env, OWNER)
    expect(all('SELECT id FROM recommendations')).toEqual([])
  })
})
