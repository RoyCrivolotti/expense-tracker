// @vitest-environment node
/**
 * The list's `cardBill` field, end to end: pushes go through the real capture Worker, purchases and statements through
 * the real routes, and the list is read through the real middleware. Cards, wordings and amounts are invented.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OWNER } from '#functions/_shared/testing/expenseWorld.ts'
import {
  announcement,
  balanceNotice,
  cardBillWorld,
  moneyInByJoinedPush,
  type CardBillWorld,
} from '#functions/_shared/testing/cardBillWorld.ts'
import type { CardBill } from '#src/domain/capture/cardBill.ts'

let w: CardBillWorld

const worldOn = (sqlite: ReturnType<typeof migratedDatabase>) => cardBillWorld(sqlite, sqliteD1(sqlite, newStats()))

beforeEach(async () => {
  w = await worldOn(migratedDatabase())
})

const billOf = async (id: string) => (await w.listed()).find((r) => r.id === id)?.cardBill
const cardOf = (
  bill: CardBill | null | undefined,
  accountId: number,
) => bill?.cards.find((c) => c.accountId === accountId)

describe('the cardBill field', () => {
  it('is null for a person with no active deferred card', async () => {
    await w.account('Ejemplo Current', 'immediate')
    const id = (await w.push(...balanceNotice('1.071,00', '2027-03-05T07:10:00+01:00')))!

    expect(await billOf(id)).toBeNull()
  })

  it('names the statement a balance notice would pay and says its amount is near it', async () => {
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    const orbita = await w.account('Orbita Platinum', 'deferred')
    await w.spend(nimbus, '2027-02', 110_000)
    await w.spend(nimbus, '2027-02', 5_000, 'refund')
    await w.spend(nimbus, '2027-03', 2_500)
    const id = (await w.push(...balanceNotice('1.071,00', '2027-03-05T07:10:00+01:00')))!

    const bill = await billOf(id)
    expect(bill).toMatchObject({ looked: true, remembered: null, moneyLeft: true })
    expect(cardOf(bill, nimbus)).toMatchObject({
      name: 'Nimbus Rewards',
      toPay: { yearMonth: '2027-02', totalCents: 105_000 },
      paid: null,
      byName: false,
      amountNear: 'to-pay',
    })
    expect(cardOf(bill, orbita)).toMatchObject({ toPay: null, amountNear: null })
  })

  it('on the rollover day, pays the statement of the budget month before the payment’s own', async () => {
    w.rolloverDay(2)
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    await w.spend(nimbus, '2027-02', 48_000)
    await w.markPaid(nimbus, '2027-02', '2027-02-02')
    await w.spend(nimbus, '2027-03', 619_200)
    await w.spend(nimbus, '2027-04', 31_000)
    const id = (await w.push(...balanceNotice('6.275,00', '2027-03-02T06:30:00+01:00')))!

    expect(cardOf(await billOf(id), nimbus)).toMatchObject({
      toPay: { yearMonth: '2027-03', totalCents: 619_200 },
      amountNear: 'to-pay',
    })
  })

  it('points at a card by name for an announced bill that names it', async () => {
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    // The first announcement of the wording teaches where its merchant sits.
    await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
    const id = (await w.push(...announcement('NIMBUS REWARDS', '412,30', '2027-03-06')))!

    const bill = await billOf(id)
    expect(bill?.moneyLeft).toBe(true)
    expect(cardOf(bill, nimbus)).toMatchObject({ byName: true, toPay: null })
  })

  it('reads the person’s answers: a yes for the sender, a no for it, and a no on the payment', async () => {
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    await w.spend(nimbus, '2027-02', 41_230)
    await w.push(...announcement('Agua Ejemplo', '3,05', '2027-03-04'))
    const yes = (await w.push(...announcement('Liquidacion Mensual', '412,30', '2027-03-06')))!
    const no = (await w.push(...announcement('Seguro Ficticio', '412,30', '2027-03-07')))!
    const marked = (await w.push(...balanceNotice('412,30', '2027-03-06T07:10:00+01:00')))!
    const answer = w.sqlite.prepare(
      'INSERT INTO capture_card_bills (owner, key, account_id, answer, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
    answer.run(OWNER, 'liquidacion mensual', nimbus, 'yes', '2027-03-01T00:00:00Z')
    answer.run(OWNER, 'seguro ficticio', null, 'no', '2027-03-01T00:00:00Z')
    answer.run('someone@example.com', 'agua ejemplo', null, 'no', '2027-03-01T00:00:00Z')
    w.sqlite.prepare('UPDATE recommendations SET not_card_bill = 1 WHERE id = ?').run(marked)

    expect(await billOf(yes)).toMatchObject({ looked: true, remembered: nimbus })
    expect(await billOf(no)).toMatchObject({ looked: false, remembered: null })
    expect(await billOf(marked)).toMatchObject({ looked: false })
  })

  it('does not look at a payment a joined push shows as money in, though it arrived with no direction', async () => {
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    await w.spend(nimbus, '2027-02', 41_230)
    const { first, joined } = await moneyInByJoinedPush(w, '412,30')

    expect(joined).toBe(first)
    const listed = (await w.listed()).find((r) => r.id === first)
    expect([listed?.suggestedType, listed?.suggestion?.type]).toEqual(['expense', 'income'])
    expect(listed?.cardBill).toMatchObject({ looked: false })
  })

  it('goes on without the answers on a database that has not had their migration yet', async () => {
    w = await worldOn(migratedDatabase('0046'))
    await w.account('Ejemplo Current', 'immediate')
    const nimbus = await w.account('Nimbus Rewards', 'deferred')
    await w.spend(nimbus, '2027-02', 10_000)
    const id = (await w.push(...balanceNotice('100,00', '2027-03-05T07:10:00+01:00')))!

    expect(cardOf(await billOf(id), nimbus)).toMatchObject({ amountNear: 'to-pay' })
  })
})
