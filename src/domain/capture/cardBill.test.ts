/**
 * The card-bill rules with invented cards, accounts and amounts. Totals run from a few euros to thousands, charges sit
 * above, below and on them, and rollover days other than one appear, since a rollover day is what makes the payment's
 * own budget month a poor guide to the statement it pays.
 */
import { describe, expect, it } from 'vitest'
import { accountNameWords, countingWords } from './cardBillWords'
import {
  cardBillFor,
  cardBillOutcome,
  nearTotal,
  paidRecently,
  shownType,
  statementToPay,
  type CardBill,
  type CardBillAccount,
  type CardBillAnswer,
  type CardBillContext,
  type CardBillPayment,
  type CardStatement,
} from './cardBill'

const CURRENT: CardBillAccount = { id: 1, name: 'Ejemplo Current', settlement: 'immediate', active: true }
const SAVINGS: CardBillAccount = { id: 2, name: 'Hucha Savings', settlement: 'immediate', active: true }
const NIMBUS: CardBillAccount = { id: 10, name: 'Nimbus Rewards', settlement: 'deferred', active: true }
const ORBITA: CardBillAccount = { id: 11, name: 'Orbita Platinum', settlement: 'deferred', active: true }
/** Carries the bank's name that the current account carries too. */
const EJEMPLO_CREDIT: CardBillAccount = { id: 12, name: 'Ejemplo Credit', settlement: 'deferred', active: true }
const RETIRED: CardBillAccount = { id: 13, name: 'Vieja Gold', settlement: 'deferred', active: false }

const unpaid = (
  accountId: number,
  yearMonth: string,
  totalCents: number,
): CardStatement => ({ accountId, yearMonth, totalCents, paid: false, paidOn: null })
const paid = (
  accountId: number,
  yearMonth: string,
  totalCents: number,
  paidOn: string,
): CardStatement => ({ accountId, yearMonth, totalCents, paid: true, paidOn })

function context(over: Partial<CardBillContext> = {}): CardBillContext {
  return {
    accounts: [CURRENT, SAVINGS, NIMBUS, ORBITA],
    statements: [],
    answers: new Map(),
    rolloverDay: 1,
    ...over,
  }
}

/** Money out on the current account, with a minus, unnamed, in euros. */
function payment(over: Partial<CardBillPayment> = {}): CardBillPayment {
  return {
    amountCents: 10_000,
    currency: 'EUR',
    type: 'expense',
    accountId: CURRENT.id,
    localDate: '2027-03-05',
    occurredAt: '2027-03-05T07:10:00+01:00',
    merchantRaw: null,
    amountMinus: true,
    notCardBill: false,
    ...over,
  }
}

const card = (
  bill: CardBill | null,
  accountId: number,
) => bill!.cards.find((c) => c.accountId === accountId)!
const NO_DEVICE = { fitsSeries: false, edge: false }

describe('nearTotal', () => {
  it.each([
    // [charge, total, near]: a few euros, a few hundred, a few thousand, on and around the 20% line both ways.
    [345, 345, true],
    [414, 345, true],
    [415, 345, false],
    [276, 345, true],
    [275, 345, false],
    [1_200, 1_000, true],
    [1_201, 1_000, false],
    [800, 1_000, true],
    [799, 1_000, false],
    [11_999, 10_000, true],
    [12_001, 10_000, false],
    [8_001, 10_000, true],
    [7_999, 10_000, false],
    [208_165, 173_471, true],
    [208_166, 173_471, false],
    [138_777, 173_471, true],
    [138_776, 173_471, false],
  ])('%i against %i is %s', (charge, total, near) => {
    expect(nearTotal(charge, total)).toBe(near)
  })

  it('is never near a total of zero or below, which has nothing to pay', () => {
    for (const total of [0, -1, -4_500]) {
      expect(nearTotal(0, total)).toBe(false)
      expect(nearTotal(Math.abs(total), total)).toBe(false)
    }
  })
})

describe('countingWords', () => {
  const none = new Set<string>()

  it('folds case and accents and splits on anything that is not a letter or digit', () => {
    expect(countingWords('NÍMBUS-Rewards/Ëxtra', none)).toEqual(new Set(['nimbus', 'rewards', 'extra']))
  })

  it('drops short words, words with a digit, filler and the words of a current account', () => {
    const accounts = accountNameWords(['Ejemplo Current'])
    expect(countingWords('Go Ab1 Pay Tarjeta Crédito EJEMPLO Nimbus 4821', accounts)).toEqual(new Set(['nimbus']))
  })
})

describe('statementToPay', () => {
  it('takes the oldest unpaid month with something logged, not the payment’s own month', () => {
    const statements = [
      unpaid(10, '2027-02', 4_210),
      unpaid(10, '2027-03', 9_990),
      paid(10, '2027-01', 3_000, '2027-02-01'),
    ]
    expect(statementToPay(statements, '2027-03-02', 2)).toEqual({ yearMonth: '2027-02', totalCents: 4_210 })
  })

  it('skips a month whose total is zero or below', () => {
    const statements = [unpaid(10, '2027-01', 0), unpaid(10, '2027-02', -1_250), unpaid(10, '2027-03', 87)]
    expect(statementToPay(statements, '2027-03-20', 1)).toEqual({ yearMonth: '2027-03', totalCents: 87 })
  })

  it.each([
    // [payment day, rollover day, last month it may pay]
    ['2027-03-15', 1, '2027-04'],
    ['2027-03-01', 2, '2027-04'],
    ['2027-03-02', 2, '2027-05'],
    ['2027-03-12', 13, '2027-04'],
    ['2027-03-13', 13, '2027-05'],
    ['2027-12-28', 28, '2028-02'],
  ])('a payment on %s with rollover day %i reaches %s and no further', (day, rollover, last) => {
    const after = `${last.slice(0, 5)}${String(Number(last.slice(5)) + 1).padStart(2, '0')}`
    expect(statementToPay([unpaid(10, last, 500)], day, rollover)).toEqual({ yearMonth: last, totalCents: 500 })
    expect(statementToPay([unpaid(10, last === '2028-02' ? '2028-03' : after, 500)], day, rollover)).toBeNull()
  })

  it('is null when every month is paid or empty', () => {
    expect(statementToPay([paid(10, '2027-02', 4_000, '2027-03-01'), unpaid(10, '2027-03', 0)], '2027-03-05', 1)).toBe(
      null,
    )
    expect(statementToPay([], '2027-03-05', 1)).toBeNull()
  })
})

describe('paidRecently', () => {
  it('keeps a statement marked paid within ten days either side, the closest', () => {
    const statements = [paid(10, '2027-01', 3_000, '2027-02-20'), paid(10, '2027-02', 5_500, '2027-02-27')]
    expect(paidRecently(statements, '2027-03-05')).toEqual({
      yearMonth: '2027-02',
      totalCents: 5_500,
      paidOn: '2027-02-27',
    })
    expect(paidRecently([paid(10, '2027-03', 700, '2027-03-15')], '2027-03-05')).toMatchObject({ paidOn: '2027-03-15' })
  })

  it('does not keep one paid eleven days before', () => {
    expect(paidRecently([paid(10, '2027-02', 5_500, '2027-02-22')], '2027-03-05')).toBeNull()
  })

  it('takes the later day when two are as close', () => {
    const statements = [paid(10, '2027-01', 100, '2027-03-02'), paid(10, '2027-02', 200, '2027-03-08')]
    expect(paidRecently(statements, '2027-03-05')?.paidOn).toBe('2027-03-08')
  })
})

describe('cardBillFor: which payments are looked at', () => {
  const statements = [unpaid(NIMBUS.id, '2027-02', 10_000)]

  it('is null when the person has no active deferred card', () => {
    expect(cardBillFor(payment(), context({ accounts: [CURRENT, RETIRED], statements }))).toBeNull()
  })

  it('looks at money out in euros with an amount, from a current account or none, typed as an expense or not at all', () => {
    for (const p of [payment(), payment({ type: null }), payment({ accountId: null }), payment({ currency: null })]) {
      expect(cardBillFor(p, context({ statements }))?.looked).toBe(true)
    }
  })

  it.each([
    ['money in', { type: 'income' as const }],
    ['a refund', { type: 'refund' as const }],
    ['an investment', { type: 'investment' as const }],
    ['another currency', { currency: 'USD' }],
    ['no amount', { amountCents: null }],
    ['an amount of zero', { amountCents: 0 }],
    ['a purchase on a deferred card', { accountId: NIMBUS.id }],
    ['a purchase on a deferred card no longer in use', { accountId: RETIRED.id }],
    ['a payment the person said is not a card bill', { notCardBill: true }],
  ])('does not look at %s, though every card is still listed', (_name, over) => {
    const bill = cardBillFor(
      payment({ merchantRaw: 'NIMBUS REWARDS', ...over }),
      context({ accounts: [CURRENT, NIMBUS, ORBITA, RETIRED], statements }),
    )
    expect(bill?.looked).toBe(false)
    expect(bill?.cards.map((c) => c.accountId)).toEqual([NIMBUS.id, ORBITA.id])
    expect(bill?.cards.every((c) => !c.byName && c.amountNear === null)).toBe(true)
    expect(card(bill, NIMBUS.id).toPay).toEqual({ yearMonth: '2027-02', totalCents: 10_000 })
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'none' })
  })

  it('does not look at a sender the person answered no for', () => {
    const answers = new Map<string, CardBillAnswer>([['nimbus rewards', { answer: 'no' }]])
    const bill = cardBillFor(payment({ merchantRaw: 'Nimbus Rewards' }), context({ statements, answers }))
    expect(bill?.looked).toBe(false)
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'none' })
  })
})

describe('cardBillFor: the name', () => {
  const accounts = [CURRENT, SAVINGS, NIMBUS, ORBITA, EJEMPLO_CREDIT]
  const nameOf = (
    merchantRaw: string,
    over: Partial<CardBillContext> = {},
  ) => cardBillFor(payment({ merchantRaw, amountMinus: false }), context({ accounts, ...over }))

  it('points at a card sharing one counting word, whatever the case and accents', () => {
    const bill = nameOf('NÍMBUS CARDS')
    expect(bill?.cards.filter((c) => c.byName).map((c) => c.accountId)).toEqual([NIMBUS.id])
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })

  it.each([
    ['a shared word under three letters', 'Xy Pagos', { accounts: [CURRENT, { ...NIMBUS, name: 'Xy Club' }] }],
    ['a shared word with a digit', 'Nimbus2 Recibo', { accounts: [CURRENT, { ...NIMBUS, name: 'Nimbus2 Club' }] }],
    ['filler only', 'TARJETA VISA CREDITO', {}],
    ['the bank’s name a current account carries too', 'EJEMPLO CARDS', {}],
  ])('does not point at a card for %s', (_name, merchant, over) => {
    expect(nameOf(merchant, over)?.cards.some((c) => c.byName)).toBe(false)
  })

  it('never fires for a whole message, which carries an amount with its currency', () => {
    const bill = nameOf('Cargo de 100,00 EUR de NIMBUS REWARDS')
    expect(bill?.cards.some((c) => c.byName)).toBe(false)
  })

  it('asks which card when two cards share the word', () => {
    const twins = [CURRENT, NIMBUS, { ...ORBITA, name: 'Nimbus Business' }]
    const bill = nameOf('NIMBUS', { accounts: twins })
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'which', accountIds: [NIMBUS.id, ORBITA.id] })
  })

  it('fires with no minus and not announced: the guards are on the amount alone', () => {
    const bill = nameOf('Nimbus Rewards Liquidacion', { statements: [unpaid(NIMBUS.id, '2027-02', 999_999)] })
    expect(bill?.moneyLeft).toBe(false)
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })

  it('fires with nothing to pay, so the review can say so', () => {
    const bill = nameOf('NIMBUS')
    expect(card(bill, NIMBUS.id).toPay).toBeNull()
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })
})

describe('cardBillFor: the amount', () => {
  const amountOf = (
    amountCents: number,
    statements: CardStatement[],
    over: Partial<CardBillPayment> = {},
    rolloverDay = 1,
  ) => cardBillFor(payment({ amountCents, ...over }), context({ statements, rolloverDay }))

  it.each([
    // [charge, total]: 0%, within above, within below, 19.99%, exactly 20% both ways, small and large.
    [10_000, 10_000],
    [11_500, 10_000],
    [8_600, 10_000],
    [11_999, 10_000],
    [12_000, 10_000],
    [8_000, 10_000],
    [414, 345],
    [208_165, 173_471],
  ])('points at the card for %i against a statement of %i', (charge, total) => {
    const bill = amountOf(charge, [unpaid(NIMBUS.id, '2027-02', total)])
    expect(card(bill, NIMBUS.id).amountNear).toBe('to-pay')
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })

  it.each([
    [12_001, 10_000],
    [7_999, 10_000],
    [415, 345],
    [208_166, 173_471],
  ])('does not for %i against %i, just over 20%', (charge, total) => {
    const bill = amountOf(charge, [unpaid(NIMBUS.id, '2027-02', total)])
    expect(card(bill, NIMBUS.id).amountNear).toBeNull()
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'none' })
  })

  it('compares with the oldest unpaid month, not a newer one nearer the amount', () => {
    const bill = amountOf(9_000, [unpaid(NIMBUS.id, '2027-01', 4_000), unpaid(NIMBUS.id, '2027-02', 9_000)])
    expect(card(bill, NIMBUS.id).toPay).toEqual({ yearMonth: '2027-01', totalCents: 4_000 })
    expect(card(bill, NIMBUS.id).amountNear).toBeNull()
  })

  it('pays the previous budget month’s statement on the rollover day', () => {
    // Day 2 with rollover day 2 is the next budget month's first day; the statement it pays is the one before.
    const bill = amountOf(
      62_750,
      [paid(NIMBUS.id, '2027-02', 50_000, '2027-02-01'), unpaid(NIMBUS.id, '2027-03', 61_920)],
      { localDate: '2027-03-02', occurredAt: '2027-03-02T06:30:00+01:00' },
      2,
    )
    expect(card(bill, NIMBUS.id)).toMatchObject({ toPay: { yearMonth: '2027-03' }, amountNear: 'to-pay' })
  })

  it('stops at the month after the payment’s own budget month', () => {
    const later = [unpaid(NIMBUS.id, '2027-05', 10_000)]
    expect(card(amountOf(10_000, later), NIMBUS.id).toPay).toBeNull()
    const next = [unpaid(NIMBUS.id, '2027-04', 10_000)]
    expect(card(amountOf(10_000, next), NIMBUS.id).toPay).toMatchObject({ yearMonth: '2027-04' })
  })

  it('has nothing to compare with when no month is unpaid', () => {
    const bill = amountOf(10_000, [paid(NIMBUS.id, '2027-01', 10_000, '2027-02-01')])
    expect(card(bill, NIMBUS.id)).toMatchObject({ toPay: null, paid: null, amountNear: null })
  })

  it('compares with a statement marked paid within ten days, for the “already paid” case', () => {
    const recent = amountOf(10_200, [paid(NIMBUS.id, '2027-02', 10_000, '2027-02-24')])
    expect(card(recent, NIMBUS.id)).toMatchObject({ paid: { paidOn: '2027-02-24' }, amountNear: 'paid' })
    expect(cardBillOutcome(recent, NO_DEVICE)).toEqual({ kind: 'ask', accountId: NIMBUS.id })
    const eleven = amountOf(10_200, [paid(NIMBUS.id, '2027-02', 10_000, '2027-02-22')])
    expect(card(eleven, NIMBUS.id)).toMatchObject({ paid: null, amountNear: null })
  })

  it('prefers the statement to pay over one paid recently', () => {
    const bill = amountOf(10_000, [
      paid(NIMBUS.id, '2027-01', 10_000, '2027-03-01'),
      unpaid(NIMBUS.id, '2027-02', 9_500),
    ])
    expect(card(bill, NIMBUS.id).amountNear).toBe('to-pay')
  })
})

describe('cardBillOutcome: the guards on the amount', () => {
  const statements = [unpaid(NIMBUS.id, '2027-02', 10_000)]

  it('does not ask on the amount alone when the push says nothing of money leaving', () => {
    const bill = cardBillFor(payment({ amountMinus: false }), context({ statements }))
    expect(card(bill, NIMBUS.id).amountNear).toBe('to-pay')
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'none' })
    expect(cardBillOutcome(cardBillFor(payment({ amountMinus: null }), context({ statements })), NO_DEVICE)).toEqual({
      kind: 'none',
    })
  })

  it('asks when the amount carried a minus', () => {
    expect(cardBillOutcome(cardBillFor(payment(), context({ statements })), NO_DEVICE)).toEqual({
      kind: 'ask',
      accountId: NIMBUS.id,
    })
  })

  it('asks when the bank announced the bill for a later day', () => {
    const announced = payment({ amountMinus: false, occurredAt: '2027-03-03T19:00:00+01:00' })
    expect(cardBillOutcome(cardBillFor(announced, context({ statements })), NO_DEVICE)).toEqual({
      kind: 'ask',
      accountId: NIMBUS.id,
    })
  })

  it('leaves a payment that fits a monthly series to the series', () => {
    const bill = cardBillFor(payment(), context({ statements }))
    expect(cardBillOutcome(bill, { fitsSeries: true, edge: false })).toEqual({ kind: 'none' })
  })

  it('still asks by name for a payment that fits a monthly series', () => {
    const bill = cardBillFor(payment({ merchantRaw: 'NIMBUS' }), context({ statements }))
    expect(cardBillOutcome(bill, { fitsSeries: true, edge: false })).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })
})

describe('cardBillOutcome: a remembered sender', () => {
  const yes = new Map<string, CardBillAnswer>([['liquidacion mensual', { answer: 'yes', accountId: ORBITA.id }]])
  const remembered = (
    amountCents: number,
    over: Partial<CardBillContext> = {},
  ) =>
    cardBillFor(
      payment({ amountCents, merchantRaw: 'LIQUIDACION MENSUAL', amountMinus: false }),
      context({
        answers: yes,
        statements: [unpaid(ORBITA.id, '2027-02', 5_000), unpaid(NIMBUS.id, '2027-02', 5_000)],
        ...over,
      }),
    )

  it('is one tap when the amount is near and the day is clear, whatever the words share and the guards say', () => {
    const bill = remembered(5_400)
    expect(bill?.remembered).toBe(ORBITA.id)
    expect(cardBillOutcome(bill, { fitsSeries: true, edge: false })).toEqual({ kind: 'ready', accountId: ORBITA.id })
  })

  it('goes through review on a budget-month edge', () => {
    expect(cardBillOutcome(remembered(5_400), { fitsSeries: false, edge: true })).toEqual({
      kind: 'ask',
      accountId: ORBITA.id,
    })
  })

  it('goes through review with the card chosen when the amount is more than 20% off', () => {
    expect(cardBillOutcome(remembered(6_001), NO_DEVICE)).toEqual({ kind: 'ask', accountId: ORBITA.id })
  })

  it('goes through review when the statement was marked paid already', () => {
    const bill = remembered(5_000, { statements: [paid(ORBITA.id, '2027-02', 5_000, '2027-03-01')] })
    expect(card(bill, ORBITA.id).amountNear).toBe('paid')
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'ask', accountId: ORBITA.id })
  })

  it('counts as no answer once the card is no longer an active deferred card', () => {
    const bill = remembered(5_400, { accounts: [CURRENT, NIMBUS, { ...ORBITA, active: false }] })
    expect(bill?.remembered).toBeNull()
  })

  it('falls back to the ordinary rules once the answer is forgotten: no shared word and no minus ask nothing', () => {
    const bill = remembered(5_000, { answers: new Map() })
    expect(bill?.remembered).toBeNull()
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'none' })
  })

  it('a remembered no stops the name and the amount, and forgetting it brings both back', () => {
    const no = new Map<string, CardBillAnswer>([['nimbus', { answer: 'no' }]])
    const statements = [unpaid(NIMBUS.id, '2027-02', 10_000)]
    const asked = (answers: Map<string, CardBillAnswer>) =>
      cardBillOutcome(cardBillFor(payment({ merchantRaw: 'NIMBUS' }), context({ statements, answers })), NO_DEVICE)
    expect(asked(no)).toEqual({ kind: 'none' })
    expect(asked(new Map())).toEqual({ kind: 'ask', accountId: NIMBUS.id })
  })
})

describe('cardBillOutcome: two cards', () => {
  it('asks which when two cards fit the amount', () => {
    const bill = cardBillFor(
      payment({ amountCents: 2_000 }),
      context({ statements: [unpaid(NIMBUS.id, '2027-02', 1_900), unpaid(ORBITA.id, '2027-01', 2_300)] }),
    )
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'which', accountIds: [NIMBUS.id, ORBITA.id] })
  })

  it('asks which when one fits by name and another by amount', () => {
    const bill = cardBillFor(
      payment({ amountCents: 75_000, merchantRaw: 'ORBITA' }),
      context({ statements: [unpaid(NIMBUS.id, '2027-02', 70_000), unpaid(ORBITA.id, '2027-02', 1_000)] }),
    )
    expect(card(bill, ORBITA.id)).toMatchObject({ byName: true, amountNear: null })
    expect(card(bill, NIMBUS.id)).toMatchObject({ byName: false, amountNear: 'to-pay' })
    expect(cardBillOutcome(bill, NO_DEVICE)).toEqual({ kind: 'which', accountIds: [NIMBUS.id, ORBITA.id] })
  })

  it('is none with no card at all', () => {
    expect(cardBillOutcome(null, NO_DEVICE)).toEqual({ kind: 'none' })
  })
})

describe('shownType', () => {
  it('is the suggestion’s type when there is a suggestion, even an empty one, else the type it arrived with', () => {
    expect(shownType({ suggestedType: 'expense', suggestion: { type: 'income' } })).toBe('income')
    expect(shownType({ suggestedType: 'expense', suggestion: { type: null } })).toBeNull()
    expect(shownType({ suggestedType: 'refund', suggestion: null })).toBe('refund')
    expect(shownType({ suggestedType: null })).toBeNull()
  })
})
