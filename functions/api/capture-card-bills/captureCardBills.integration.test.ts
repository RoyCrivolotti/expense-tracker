// @vitest-environment node
/**
 * The remembered card-bill answers as Settings reads them, and Forget, through the real middleware and migrations.
 * Pushes go through the real capture Worker so the answers are the ones the two decision routes store. Cards, wordings
 * and amounts are invented.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import { MAX_CARD_BILLS_LISTED, type RememberedCardBill } from '#src/domain/ports/captureCardBills.ts'
import { onRequestPost as cardBill } from '../recommendations/[id]/card-bill'
import { onRequestPost as notCardBill } from '../recommendations/[id]/not-card-bill'
import { onRequestDelete as forget, onRequestGet as list } from './index'

let w: CardBillWorld
let nimbus: number
let orbit: number

beforeEach(async () => {
  const sqlite = migratedDatabase()
  w = await cardBillWorld(sqlite, sqliteD1(sqlite, newStats()))
  await w.account('Ejemplo Current', 'immediate')
  nimbus = await w.account('Nimbus Rewards', 'deferred')
  orbit = await w.account('Orbit Platinum', 'deferred')
  await w.spend(nimbus, '2027-02', 41_230)
  await w.spend(orbit, '2027-02', 9_870)
  // The first announcement of the wording teaches where its merchant sits.
  await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
})

const PATH = '/../capture-card-bills'

async function listed(email = OWNER): Promise<RememberedCardBill[]> {
  const response = await w.world.call(list, { path: PATH, email })
  expect(response.status).toBe(200)
  return (await response.json<{ cardBills: RememberedCardBill[] }>()).cardBills
}

const forgetting = (
  body: unknown,
  email = OWNER,
) => w.world.call(forget, { method: 'DELETE', path: PATH, body, email })

const markedPaid = (
  id: string,
  accountId: number,
  with_: string[] = [],
) =>
  w.world.call(cardBill, {
    method: 'POST',
    path: `/../recommendations/${id}/card-bill`,
    params: { id },
    body: { accountId, yearMonth: '2027-02', paidOn: '2027-03-06', with: with_ },
  })

const notABill = (id: string) =>
  w.world.call(notCardBill, { method: 'POST', path: `/../recommendations/${id}/not-card-bill`, params: { id } })

/** An answer stored straight into the table, for another person or a time the routes cannot choose. */
function answer(
  key: string,
  over: { owner?: string; accountId?: number | null; at?: string } = {},
) {
  const accountId = over.accountId === undefined ? null : over.accountId
  w.sqlite
    .prepare('INSERT INTO capture_card_bills (owner, key, account_id, answer, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(over.owner ?? OWNER, key, accountId, accountId === null ? 'no' : 'yes', over.at ?? '2027-03-01T10:00:00.000Z')
}

const one = <T>(
  sql: string,
  ...params: Array<string | number>
) => w.sqlite.prepare(sql).get(...params) as T
const stateOf = (id: string) => one<{ state: string }>('SELECT state FROM recommendations WHERE id = ?', id).state
const keys = () =>
  (
    w.sqlite.prepare('SELECT owner, key FROM capture_card_bills ORDER BY owner, key').all() as Array<{
      owner: string
      key: string
    }>
  ).map((r) => `${r.owner === OWNER ? 'me' : 'other'}:${r.key}`)

describe('the list of remembered answers', () => {
  it('is empty before any answer', async () => {
    expect(await listed()).toEqual([])
  })

  it('lists a yes with its card and a no with none, as the two routes store them', async () => {
    const bill = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-03-06')))!
    const insurer = (await w.push(...announcement('Seguro Ficticio', '412,30', '2027-03-07')))!
    expect((await markedPaid(bill, nimbus)).status).toBe(200)
    expect((await notABill(insurer)).status).toBe(200)

    const found = await listed()

    expect(found.map(({ key, answer, card }) => ({ key, answer, card }))).toEqual(
      expect.arrayContaining([
        { key: 'seguro ficticio', answer: 'no', card: null },
        { key: 'liquidacion mensual', answer: 'yes', card: { id: nimbus, name: 'Nimbus Rewards', active: true } },
      ]),
    )
    expect(found).toHaveLength(2)
    expect(found.every((a) => !Number.isNaN(Date.parse(a.updatedAt)))).toBe(true)
  })

  it('lists the newest answer first', async () => {
    answer('primero', { at: '2027-03-01T10:00:00.000Z' })
    answer('tercero', { accountId: nimbus, at: '2027-03-03T10:00:00.000Z' })
    answer('segundo', { at: '2027-03-02T10:00:00.000Z' })

    expect((await listed()).map((a) => a.key)).toEqual(['tercero', 'segundo', 'primero'])
  })

  it('names each card of several, and sorts answers of the same moment by sender', async () => {
    answer('zeta pagos', { accountId: orbit })
    answer('alfa cobros', { accountId: nimbus })
    answer('media recibos')

    expect((await listed()).map((a) => [a.key, a.card?.name ?? null])).toEqual([
      ['alfa cobros', 'Nimbus Rewards'],
      ['media recibos', null],
      ['zeta pagos', 'Orbit Platinum'],
    ])
  })

  it('still lists a yes whose card was archived, saying so, and one whose card was deleted, with no card', async () => {
    const gone = await w.account('Old Store Card', 'deferred')
    answer('tienda antigua', { accountId: gone, at: '2027-03-01T10:00:00.000Z' })
    answer('liquidacion mensual', { accountId: orbit, at: '2027-03-02T10:00:00.000Z' })
    w.sqlite.prepare('UPDATE accounts SET active = 0 WHERE id = ?').run(orbit)
    w.sqlite.prepare('DELETE FROM accounts WHERE id = ?').run(gone)

    expect(await listed()).toEqual([
      expect.objectContaining({
        key: 'liquidacion mensual',
        answer: 'yes',
        card: { id: orbit, name: 'Orbit Platinum', active: false },
      }),
      expect.objectContaining({ key: 'tienda antigua', answer: 'yes', card: null }),
    ])
  })

  it('shows a person only their own answers', async () => {
    answer('liquidacion mensual', { owner: OTHER, accountId: 999 })
    answer('seguro ficticio')

    expect((await listed()).map((a) => a.key)).toEqual(['seguro ficticio'])
    expect((await listed(OTHER)).map((a) => a.key)).toEqual(['liquidacion mensual'])
  })

  it('lists at most the newest answers it may', async () => {
    for (let n = 0; n <= MAX_CARD_BILLS_LISTED; n++) {
      answer(`remitente ${String.fromCharCode(97 + (n % 26))}${'x'.repeat(Math.floor(n / 26))}`, {
        at: `2027-03-01T10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`,
      })
    }

    const found = await listed()

    expect(found).toHaveLength(MAX_CARD_BILLS_LISTED)
    expect(found.map((a) => a.key)).not.toContain('remitente a')
  })

  it('is empty on a database that has not had the migration yet, and fails on any other error', async () => {
    answer('seguro ficticio')
    let failure = 'no such table: capture_card_bills'
    w.world.intercept((sql) => {
      if (sql.includes('FROM capture_card_bills b')) throw new Error(failure)
    })
    expect(await listed()).toEqual([])

    failure = 'disk I/O error'
    expect((await w.world.call(list, { path: PATH })).status).toBe(500)
  })

  it('leaves the dataset revision alone', async () => {
    const before = w.world.token()
    await listed()
    expect(w.world.token()).toBe(before)
  })
})

describe('Forget', () => {
  it('removes the answer, and only it: the statement stays paid and the decided payments stay decided', async () => {
    const bill = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-03-06')))!
    const notice = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!
    expect((await markedPaid(bill, nimbus, [notice])).status).toBe(200)
    answer('seguro ficticio')
    const statement = () => w.sqlite.prepare('SELECT * FROM account_statements').all()
    const paid = statement()
    const before = w.world.token()

    const response = await forgetting({ key: 'liquidacion mensual' })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(keys()).toEqual(['me:seguro ficticio'])
    expect(statement()).toEqual(paid)
    expect([stateOf(bill), stateOf(notice)]).toEqual(['dismissed', 'dismissed'])
    expect(w.world.token()).toBe(before)
  })

  it('after a yes, the sender’s waiting payment is no longer the card’s bill by memory', async () => {
    const first = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-03-06')))!
    await markedPaid(first, orbit)
    const next = (await w.push(...announcement('Liquidacion Mensual', '398,00', '2027-04-06')))!
    expect((await w.listed()).find((r) => r.id === next)?.cardBill).toMatchObject({ looked: true, remembered: orbit })

    await forgetting({ key: 'liquidacion mensual' })

    expect((await w.listed()).find((r) => r.id === next)?.cardBill).toMatchObject({ looked: true, remembered: null })
  })

  it('after a no, the sender is asked about again, except the payment the person answered itself', async () => {
    const answered = (await w.push(...announcement('NIMBUS COBROS', '412,30', '2027-03-06')))!
    const waiting = (await w.push(...announcement('NIMBUS COBROS', '412,30', '2027-03-08')))!
    await notABill(answered)
    const billOf = async (id: string) => (await w.listed()).find((r) => r.id === id)?.cardBill
    expect(await billOf(waiting)).toMatchObject({ looked: false })

    await forgetting({ key: 'nimbus cobros' })

    const again = await billOf(waiting)
    expect(again).toMatchObject({ looked: true })
    expect(again?.cards.find((c) => c.accountId === nimbus)).toMatchObject({ byName: true, amountNear: 'to-pay' })
    expect(await billOf(answered)).toMatchObject({ looked: false })
    expect(stateOf(answered)).toBe('open')
  })

  it('answers 404 for a sender with no answer, which is what a repeat gets, and for another person’s answer', async () => {
    answer('seguro ficticio')
    answer('seguro ficticio', { owner: OTHER })

    expect((await forgetting({ key: 'seguro ficticio' })).status).toBe(200)
    expect((await forgetting({ key: 'seguro ficticio' })).status).toBe(404)
    expect((await forgetting({ key: 'nunca contestado' })).status).toBe(404)
    expect(keys()).toEqual(['other:seguro ficticio'])
  })

  it.each<[string, unknown]>([
    ['no body', null],
    ['a list', ['seguro ficticio']],
    ['no key', {}],
    ['a key that is not text', { key: 7 }],
    ['an empty key', { key: '' }],
    ['a key longer than any merchant key', { key: 'x'.repeat(81) }],
  ])('refuses %s with a 400 and forgets nothing', async (_, body) => {
    answer('seguro ficticio')

    expect((await forgetting(body)).status).toBe(400)
    expect(keys()).toEqual(['me:seguro ficticio'])
  })
})
