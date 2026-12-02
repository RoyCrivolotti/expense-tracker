// @vitest-environment node
/**
 * The two card-bill routes end to end: pushes through the real capture Worker, then the routes through the real
 * middleware into the database the list reads. Cards, wordings and amounts are invented.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  moneyInByJoinedPush,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import { onRequestPost as postAccount } from '../expenses/accounts/index'
import { onRequestPost as cardBill } from './[id]/card-bill'
import { onRequestPost as notCardBill } from './[id]/not-card-bill'
import { onRequestPost as dismiss } from './[id]/dismiss'

let w: CardBillWorld
let current: number
let nimbus: number

beforeEach(async () => {
  const sqlite = migratedDatabase()
  w = await cardBillWorld(sqlite, sqliteD1(sqlite, newStats()))
  current = await w.account('Ejemplo Current', 'immediate')
  nimbus = await w.account('Nimbus Rewards', 'deferred')
  await w.spend(nimbus, '2027-02', 41_230)
})

const MISSING = '0b0c0d0e-1111-4222-8333-444455556666'
const THEIRS = '0b0c0d0e-1111-4222-8333-999900001111'

const asCardBill = (
  id: string,
  body: unknown,
) => w.world.call(cardBill, { method: 'POST', path: `/../recommendations/${id}/card-bill`, params: { id }, body })
const asNotCardBill = (id: string) =>
  w.world.call(notCardBill, { method: 'POST', path: `/../recommendations/${id}/not-card-bill`, params: { id } })
const plainly = (id: string) =>
  w.world.call(dismiss, { method: 'POST', path: `/../recommendations/${id}/dismiss`, params: { id }, body: {} })

const one = <T>(
  sql: string,
  ...params: Array<string | number>
) => w.sqlite.prepare(sql).get(...params) as T
const stateOf = (id: string) => one<{ state: string }>('SELECT state FROM recommendations WHERE id = ?', id).state
const outcomesOf = (id: string) =>
  (
    w.sqlite.prepare('SELECT outcome FROM capture_events WHERE rec_id = ?').all(id) as Array<{ outcome: string | null }>
  ).map((r) => r.outcome)
const textOf = (id: string) =>
  one<{ body: string | null }>('SELECT body FROM capture_events WHERE rec_id = ? ORDER BY rowid LIMIT 1', id).body
const statements = () => w.sqlite.prepare('SELECT account_id, year_month, paid, paid_on FROM account_statements').all()
const answers = () =>
  w.sqlite.prepare('SELECT owner, key, account_id, answer FROM capture_card_bills ORDER BY key').all()
const learnedFor = (recId: string) =>
  one<Record<string, unknown>>(
    `SELECT t.accepts, t.dismissals, t.dismiss_streak, t.ignored_at FROM capture_templates t
     JOIN capture_events e ON e.template_id = t.template_id AND e.owner = t.owner WHERE e.rec_id = ?`,
    recId,
  )

/** An announced bill naming its merchant (the wording taught where the merchant sits) and its balance notice. */
async function billTwice(): Promise<{ named: string; unnamed: string }> {
  await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
  const named = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-03-06')))!
  const unnamed = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!
  return { named, unnamed }
}

describe('Mark paid', () => {
  it('marks the statement paid on the day sent, takes both payments off with the outcome card-bill, and moves the revision', async () => {
    const { named, unnamed } = await billTwice()
    const before = w.world.token()

    const response = await asCardBill(unnamed, {
      accountId: nimbus,
      yearMonth: '2027-02',
      paidOn: '2027-03-06',
      with: [named],
    })

    expect(response.status).toBe(200)
    expect(statements()).toEqual([{ account_id: nimbus, year_month: '2027-02', paid: 1, paid_on: '2027-03-06' }])
    expect([stateOf(named), stateOf(unnamed)]).toEqual(['dismissed', 'dismissed'])
    expect([...outcomesOf(named), ...outcomesOf(unnamed)].every((o) => o === 'card-bill')).toBe(true)
    expect([textOf(named), textOf(unnamed)]).toEqual([null, null])
    expect(w.world.token()).not.toBe(before)
    expect((await w.listed()).map((r) => r.id)).not.toContain(unnamed)
  })

  it('remembers the sender of an announcement marked from its unnamed charge', async () => {
    const { named, unnamed } = await billTwice()

    await asCardBill(unnamed, { accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06', with: [named] })

    expect(answers()).toEqual([{ owner: OWNER, key: 'liquidacion mensual', account_id: nimbus, answer: 'yes' }])
    const next = (await w.push(...announcement('Liquidacion Mensual', '398,00', '2027-04-06')))!
    expect((await w.listed()).find((r) => r.id === next)?.cardBill).toMatchObject({ remembered: nimbus })
  })

  it('remembers the sender of the announcement it was marked from', async () => {
    const { named, unnamed } = await billTwice()

    await asCardBill(named, { accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06', with: [unnamed] })

    expect(answers()).toEqual([{ owner: OWNER, key: 'liquidacion mensual', account_id: nimbus, answer: 'yes' }])
  })

  it('takes a named payment of the same amount off the list without remembering its sender', async () => {
    const { named, unnamed } = await billTwice()
    // Another bill the bank announced, of the same amount, ticked with them: a second announcement is never the same
    // bill as the first, so its sender learns nothing.
    const gym = (await w.push(...announcement('Gimnasio Ficticio', '412,30', '2027-03-07')))!

    expect(
      (await asCardBill(named, { accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06', with: [unnamed, gym] }))
        .status,
    ).toBe(200)

    expect(stateOf(gym)).toBe('dismissed')
    expect(answers()).toEqual([{ owner: OWNER, key: 'liquidacion mensual', account_id: nimbus, answer: 'yes' }])
  })

  it('teaches the wording nothing: accepts, dismissals and the streak stay where they were', async () => {
    const { named, unnamed } = await billTwice()
    const wording = learnedFor(named)
    const notice = learnedFor(unnamed)

    await asCardBill(named, { accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06', with: [unnamed] })

    expect(learnedFor(named)).toEqual(wording)
    expect(learnedFor(unnamed)).toEqual(notice)
  })

  it('three times never mutes the notices, as three plain dismissals would', async () => {
    for (const day of ['05', '12', '19']) {
      const id = (await w.push(...balanceNotice('412,30', `2027-03-${day}T07:10:00+01:00`)))!
      expect((await asCardBill(id, { accountId: nimbus })).status).toBe(200)
    }
    expect(await w.push(...balanceNotice('412,30', '2027-03-26T07:10:00+01:00'))).toEqual(expect.any(String))
  })

  it('writes no statement when sent none, for a bill already paid or with nothing to pay', async () => {
    await w.markPaid(nimbus, '2027-02', '2027-03-01')
    const id = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!

    expect((await asCardBill(id, { accountId: nimbus, with: [] })).status).toBe(200)

    expect(statements()).toEqual([{ account_id: nimbus, year_month: '2027-02', paid: 1, paid_on: '2027-03-01' }])
    expect(stateOf(id)).toBe('dismissed')
  })
})

describe('The two ways a statement is marked paid', () => {
  it('store the same row, so the card-bill copy of the upsert cannot drift from the statement route’s', async () => {
    const id = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!
    const row = (yearMonth: string) =>
      w.sqlite.prepare('SELECT * FROM account_statements WHERE year_month = ?').get(yearMonth) as Record<
        string,
        unknown
      >

    await asCardBill(id, { accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06' })
    await w.markPaid(nimbus, '2027-01', '2027-03-06')

    expect(row('2027-02')).toEqual({ ...row('2027-01'), year_month: '2027-02' })
  })
})

describe('Mark paid refuses, and changes nothing', () => {
  let id: string
  let other: string
  beforeEach(async () => {
    id = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!
    other = (await w.push(...balanceNotice('412,30', '2027-03-07T07:10:00+01:00')))!
  })
  const valid = () => ({ accountId: nimbus, yearMonth: '2027-02', paidOn: '2027-03-06' })

  function expectUnchanged(): void {
    expect(statements()).toEqual([])
    expect([stateOf(id), stateOf(other)]).toEqual(['open', 'open'])
    expect([...outcomesOf(id), ...outcomesOf(other)]).toEqual([null, null])
    expect(answers()).toEqual([])
  }

  const BAD: Array<[string, () => Record<string, unknown>]> = [
    ['no accountId', () => ({ yearMonth: '2027-02', paidOn: '2027-03-06' })],
    ['a month with no day', () => ({ accountId: nimbus, yearMonth: '2027-02' })],
    ['a day with no month', () => ({ accountId: nimbus, paidOn: '2027-03-06' })],
    ['a month that is none', () => ({ ...valid(), yearMonth: '2027-13' })],
    ['a day that is none', () => ({ ...valid(), paidOn: '2027-02-30' })],
    ['with that is not a list', () => ({ ...valid(), with: 'x' })],
    ['with holding something other than ids', () => ({ ...valid(), with: [7] })],
    ['with naming the payment itself', () => ({ ...valid(), with: [id] })],
    ['with naming one twice', () => ({ ...valid(), with: [other, other] })],
    [
      'with naming more than ten',
      () => ({ ...valid(), with: Array.from({ length: 11 }, (_, i) => MISSING.replace(/66$/, String(10 + i))) }),
    ],
  ]

  it.each(BAD)('%s is a 400', async (_name, body) => {
    expect((await asCardBill(id, body())).status).toBe(400)
    expectUnchanged()
  })

  it('a body that is not an object is a 400', async () => {
    expect((await asCardBill(id, [nimbus])).status).toBe(400)
    expectUnchanged()
  })

  it('a current account is a 400', async () => {
    expect((await asCardBill(id, { ...valid(), accountId: current })).status).toBe(400)
    expectUnchanged()
  })

  it('an account that is not there, or another person’s card, is a 404', async () => {
    const theirs = await w.world.call(postAccount, {
      email: OTHER,
      method: 'POST',
      path: '/accounts',
      body: { name: 'Nimbus Rewards', kind: 'credit', settlement: 'deferred', active: true },
    })
    const theirId = (await theirs.json<{ id: number }>()).id
    for (const accountId of [theirId, 987_654]) {
      expect((await asCardBill(id, { ...valid(), accountId })).status).toBe(404)
    }
    expectUnchanged()
  })

  it('a payment that is not there is a 404, and one decided already a 409', async () => {
    expect((await asCardBill(MISSING, valid())).status).toBe(404)
    await plainly(other)
    expect((await asCardBill(other, valid())).status).toBe(409)
    expect(statements()).toEqual([])
    expect(stateOf(id)).toBe('open')
  })

  it('another payment that is not there or is another person’s is a 404, and one decided a 409', async () => {
    w.sqlite
      .prepare(
        "INSERT INTO recommendations (id, owner, occurred_at, local_date, created_at) VALUES (?, ?, '2027-03-06', '2027-03-06', '2027-03-06')",
      )
      .run(THEIRS, OTHER)
    for (const stranger of [MISSING, THEIRS]) {
      expect((await asCardBill(id, { ...valid(), with: [stranger] })).status).toBe(404)
    }
    await plainly(other)
    expect((await asCardBill(id, { ...valid(), with: [other] })).status).toBe(409)
    expect(statements()).toEqual([])
    expect([stateOf(id), stateOf(THEIRS)]).toEqual(['open', 'open'])
  })

  it('judges another payment’s direction by the type the list shows, not the type it arrived with', async () => {
    const { named } = await billTwice()
    const template = one<{ template_id: string }>(
      'SELECT template_id FROM capture_events WHERE rec_id = ? ORDER BY rowid LIMIT 1',
      named,
    ).template_id
    const typed = (
      raw: string,
      learned: string,
    ) => {
      w.sqlite.prepare('UPDATE recommendations SET suggested_type = ? WHERE id = ?').run(raw, named)
      w.sqlite.prepare('UPDATE capture_templates SET type = ? WHERE template_id = ?').run(learned, template)
    }

    typed('expense', 'income')
    expect((await w.listed()).find((r) => r.id === named)?.suggestion?.type).toBe('income')
    expect((await asCardBill(id, { ...valid(), with: [named] })).status).toBe(409)
    expect(statements()).toEqual([])

    const { first } = await moneyInByJoinedPush(w, '412,30')
    expect(one<{ suggested_type: string }>('SELECT suggested_type FROM recommendations WHERE id = ?', first)).toEqual({
      suggested_type: 'expense',
    })
    expect((await asCardBill(id, { ...valid(), with: [first] })).status).toBe(409)
    expect(stateOf(first)).toBe('open')

    typed('income', 'expense')
    expect((await asCardBill(id, { ...valid(), with: [named] })).status).toBe(200)
    expect([stateOf(id), stateOf(named)]).toEqual(['dismissed', 'dismissed'])
  })

  it('writes nothing at all when another decision lands between the checks and the batch', async () => {
    const { named } = await billTwice()
    w.world.intercept((sql) => {
      if (/INSERT INTO account_statements/.test(sql)) {
        w.sqlite.prepare("UPDATE recommendations SET state = 'dismissed' WHERE id = ?").run(other)
      }
    })

    expect((await asCardBill(named, { ...valid(), with: [id, other] })).status).toBe(409)
    w.world.intercept(() => undefined)

    expect(statements()).toEqual([])
    expect([stateOf(named), stateOf(id)]).toEqual(['open', 'open'])
    expect([...outcomesOf(named), ...outcomesOf(id)]).toEqual([null, null])
    expect(textOf(named)).not.toBeNull()
    expect(answers()).toEqual([])
  })

  it('writes nothing when the card stops being deferred between the checks and the batch', async () => {
    w.world.intercept((sql) => {
      if (/INSERT INTO account_statements/.test(sql)) {
        w.sqlite.prepare("UPDATE accounts SET settlement = 'immediate' WHERE id = ?").run(nimbus)
      }
    })

    expect((await asCardBill(id, valid())).status).toBe(409)
    w.world.intercept(() => undefined)

    expect(statements()).toEqual([])
    expect(stateOf(id)).toBe('open')
  })
})

describe('Not a card bill', () => {
  it('keeps the payment waiting, stops the list asking, remembers a named merchant, and leaves the revision alone', async () => {
    const { named } = await billTwice()
    const before = w.world.token()
    const wording = learnedFor(named)

    expect((await asNotCardBill(named)).status).toBe(200)

    expect(stateOf(named)).toBe('open')
    expect((await w.listed()).find((r) => r.id === named)?.cardBill).toMatchObject({ looked: false })
    expect(answers()).toEqual([{ owner: OWNER, key: 'liquidacion mensual', account_id: null, answer: 'no' }])
    expect(learnedFor(named)).toEqual(wording)
    expect(w.world.token()).toBe(before)
    const later = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-04-06')))!
    expect((await w.listed()).find((r) => r.id === later)?.cardBill).toMatchObject({ looked: false })
  })

  it('marks an unnamed notice alone, with nothing to remember', async () => {
    const id = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!

    expect((await asNotCardBill(id)).status).toBe(200)

    expect(one<{ not_card_bill: number }>('SELECT not_card_bill FROM recommendations WHERE id = ?', id)).toEqual({
      not_card_bill: 1,
    })
    expect(answers()).toEqual([])
    expect((await w.listed()).find((r) => r.id === id)?.cardBill).toMatchObject({ looked: false })
  })

  it('turns a remembered yes into a no', async () => {
    const { named, unnamed } = await billTwice()
    await asCardBill(unnamed, { accountId: nimbus })
    expect(answers()).toEqual([])
    await asCardBill(named, { accountId: nimbus })
    const again = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-04-06')))!

    await asNotCardBill(again)

    expect(answers()).toEqual([{ owner: OWNER, key: 'liquidacion mensual', account_id: null, answer: 'no' }])
  })

  it('stores no answer when the payment is decided between the check and the batch', async () => {
    const { named } = await billTwice()
    w.world.intercept((sql) => {
      if (/INSERT INTO capture_card_bills/.test(sql)) {
        w.sqlite.prepare("UPDATE recommendations SET state = 'dismissed' WHERE id = ?").run(named)
      }
    })

    expect((await asNotCardBill(named)).status).toBe(409)
    w.world.intercept(() => undefined)

    expect(answers()).toEqual([])
  })

  it('is a 404 for a payment that is not there and a 409 for one decided, writing nothing', async () => {
    const { named } = await billTwice()
    await plainly(named)

    expect((await asNotCardBill(MISSING)).status).toBe(404)
    expect((await asNotCardBill(named)).status).toBe(409)
    expect(answers()).toEqual([])
  })
})
