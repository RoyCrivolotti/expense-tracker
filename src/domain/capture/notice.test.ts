import { describe, expect, it } from 'vitest'
import type { CardBill } from './cardBill'
import type { RecurringSeries } from '../engine/recurringSeries'
import { NOTICE_REASONS, paymentNotice } from './notice'
import { noticeSplit, paymentNotices } from './noticePage'
import type { ListedPayment, NoticeContext, NoticeReason, PaymentNotice } from './notice'
import type { SeriesFit, SeriesHint } from './seriesMatch'
import type { Suggestion } from './suggestion'

const ctx: NoticeContext = {
  categories: new Map([
    [7, 'Groceries'],
    [9, 'Health'],
  ]),
  accounts: new Set([3]),
  rolloverDay: 1,
}

const settled: Suggestion = {
  description: 'Supermarket',
  categoryId: 7,
  type: 'expense',
  accountId: 3,
  amountCents: 5730,
  sightings: 4,
  settled: true,
  reasons: [],
}

/** A payment at midday in the middle of a month that nothing is in doubt about. Invented data. */
function listed(
  over: Partial<ListedPayment> = {},
  suggestion: Partial<Suggestion> | null = {},
): ListedPayment {
  return {
    id: 'rec-1',
    accountId: null,
    amountCents: 5730,
    currency: 'EUR',
    occurredAt: '2026-11-12T12:30:00+01:00',
    localDate: '2026-11-12',
    createdAt: '2026-11-12T11:30:05.000Z',
    merchantRaw: 'SUPERMKT EXAMPLE 0042',
    suggestedType: 'expense',
    named: true,
    cardBill: null,
    samePayment: null,
    suggestion: suggestion === null ? null : { ...settled, ...suggestion },
    ...over,
  }
}

const verdictOf = (
  over: Partial<ListedPayment> = {},
  suggestion: Partial<Suggestion> | null = {},
  context = ctx,
) => paymentNotice(listed(over, suggestion), context).verdict

const card = (over: Partial<CardBill['cards'][number]> = {}): CardBill['cards'][number] => ({
  accountId: 5,
  name: 'Card',
  toPay: { yearMonth: '2026-10', totalCents: 41_275 },
  paid: null,
  byName: false,
  amountNear: null,
  ...over,
})

/** A monthly series the payment fits, due the day it was made. Invented data. */
const fit = (over: Partial<SeriesFit> = {}): SeriesFit => ({
  seriesKey: 'video stream|3|9|expense',
  description: 'Video Stream',
  accountId: 3,
  categoryId: 9,
  type: 'expense',
  amountCents: 5730,
  usualDate: '2026-11-12',
  daysFromUsual: 0,
  ...over,
})
const one = (over: Partial<SeriesFit> = {}): SeriesHint => ({ kind: 'series', series: fit(over) })

describe('a payment nothing is in doubt about', () => {
  it('is ready, as its type and the name of its category', () => {
    expect(paymentNotice(listed(), ctx)).toEqual({
      id: 'rec-1',
      amountCents: 5730,
      currency: 'EUR',
      name: 'Supermarket',
      type: 'expense',
      twice: false,
      verdict: { ready: true, type: 'expense', category: 'Groceries' },
    })
  })

  it.each([
    [9, 'Health'],
    [7, 'Groceries'],
  ])('is ready as income too, in category %i', (categoryId, category) => {
    expect(verdictOf({}, { type: 'income', categoryId })).toEqual({ ready: true, type: 'income', category })
  })

  it('shows the amount the wording taught, not the first reading, and an amount in the thousands', () => {
    expect(paymentNotice(listed({ amountCents: 12 }, { amountCents: 124_900 }), ctx).amountCents).toBe(124_900)
  })

  it('reads the account the suggestion gives, whatever the push first said', () => {
    expect(verdictOf({ accountId: 99 }).ready).toBe(true)
  })
})

describe('each reason for a look', () => {
  const seriesReasons = new Set<NoticeReason>()
  const cases: Array<[NoticeReason, Partial<ListedPayment>, Partial<Suggestion> | null]> = [
    ['no-amount', {}, { amountCents: null }],
    ['zero-amount', {}, { amountCents: 0 }],
    ['amount-relearned', {}, { reasons: ['amount-relearned'] }],
    ['no-merchant', { merchantRaw: null }, { description: null, categoryId: null, sightings: 0, settled: false }],
    ['no-merchant', { named: false }, { description: null, categoryId: null, sightings: 0, settled: false }],
    ['no-category', {}, { categoryId: null }],
    ['no-category', {}, { categoryId: 8 }],
    ['no-account', {}, { accountId: null }],
    ['no-account', {}, { accountId: 4 }],
    ['foreign', { currency: 'USD' }, {}],
    ['pick-type', {}, { type: null }],
    ['check-type', {}, { type: 'investment' }],
    ['refund', {}, { type: 'refund' }],
    ['month-edge', { occurredAt: '2026-11-30T23:20:00+01:00', localDate: '2026-11-30' }, {}],
    ['same-payment', { samePayment: { other: { payment: 'rec-2' }, stays: 'this', why: 'newer' as never } }, {}],
    ['new-shape', {}, { reasons: ['new-shape'] }],
    ['still-learning', {}, { sightings: 1, settled: false }],
    [
      'saved-once',
      {},
      {
        sightings: 1,
        settled: false,
        names: { shown: [{ description: 'Supermarket', categoryId: 7, exact: true }], total: 1 },
      },
    ],
    ['mixed-description', {}, { sightings: 3, settled: false }],
    [
      'mixed-description',
      {},
      {
        sightings: 1,
        settled: false,
        names: {
          shown: ['Supermarket', 'Bakery'].map((description) => ({ description, categoryId: 7, exact: true })),
          total: 2,
        },
      },
    ],
    ['new-spelling', {}, { sightings: 3, settled: false, otherSpelling: true }],
    [
      'card-bill',
      { cardBill: { looked: true, remembered: null, moneyLeft: false, cards: [card({ byName: true })] } },
      {},
    ],
  ]

  it.each(cases)('says %s', (reason, over, suggestion) => {
    expect(verdictOf(over, suggestion)).toEqual({ ready: false, reason })
  })

  it.each([
    ['monthly', one(), {}],
    ['monthly-in', one({ type: 'income' }), { type: 'income' as const }],
    ['which-monthly', { kind: 'choose', series: [fit(), fit({ description: 'Cloud Box' })] }, {}],
    ['which-monthly-in', { kind: 'choose', series: [fit(), fit()] }, { type: 'income' as const }],
    ['moved-account', { kind: 'moved', series: fit({ accountId: 4 }), pushAccountId: 3 }, {}],
    ['monthly', { kind: 'renamed', series: fit(), votedDescription: 'Supermarket' }, {}],
    ['check-type', one({ type: 'investment' }), {}],
    ['refund', one({ type: 'refund' }), { type: 'income' as const }],
    // The row says "Monthly, due…" before "No category", so the lock screen does too.
    ['monthly', one({ categoryId: 8 }), {}],
    // No series fits, and the person's name for it is a monthly charge of another, fixed price.
    ['other-price', { kind: 'none', usualCents: 599 }, {}],
  ] as Array<[NoticeReason, SeriesHint, Partial<Suggestion>]>)(
    'says %s for a monthly series it fits',
    (reason, hint, suggestion) => {
      seriesReasons.add(reason)
      expect(paymentNotice(listed({}, suggestion), ctx, hint).verdict).toEqual({ ready: false, reason })
    },
  )

  it('has a case here for every reason a notification can name', () => {
    // "announced" has a case of its own below, since its verdict carries the day.
    // "new-merchant" is the one that never comes first: with nothing saved there is no category either.
    expect(new Set([...cases.map(([reason]) => reason), ...seriesReasons, 'announced', 'new-merchant'])).toEqual(
      new Set(NOTICE_REASONS),
    )
  })

  it('names an unusual price before the budget month, as the review row does', () => {
    const atEdge = listed({ occurredAt: '2026-11-30T23:20:00+01:00', localDate: '2026-11-30' })
    expect(paymentNotice(atEdge, ctx).verdict).toEqual({ ready: false, reason: 'month-edge' })
    expect(paymentNotice(atEdge, ctx, { kind: 'none', usualCents: 599 }).verdict).toEqual({
      ready: false,
      reason: 'other-price',
    })
  })

  it('names the most pressing of several, in the order the review row picks its note', () => {
    const everything = listed(
      {
        currency: 'USD',
        occurredAt: '2026-11-30T23:20:00+01:00',
        localDate: '2026-11-30',
        samePayment: { other: { payment: 'rec-2' }, stays: 'other', why: 'newer' as never },
        cardBill: { looked: true, remembered: null, moneyLeft: false, cards: [card({ byName: true })] },
      },
      {
        amountCents: 0,
        categoryId: null,
        accountId: null,
        type: null,
        sightings: 1,
        settled: false,
        reasons: ['new-shape', 'amount-relearned'],
      },
    )
    const peel: Array<[NoticeReason, (p: ListedPayment) => ListedPayment]> = [
      ['card-bill', (p) => ({ ...p, cardBill: null })],
      ['same-payment', (p) => ({ ...p, samePayment: null })],
      ['foreign', (p) => ({ ...p, currency: 'EUR' })],
      ['zero-amount', (p) => ({ ...p, suggestion: { ...p.suggestion!, amountCents: 5730 } })],
      ['amount-relearned', (p) => ({ ...p, suggestion: { ...p.suggestion!, reasons: ['new-shape'] } })],
      ['pick-type', (p) => ({ ...p, suggestion: { ...p.suggestion!, type: 'expense' } })],
      ['no-account', (p) => ({ ...p, suggestion: { ...p.suggestion!, accountId: 3 } })],
      ['month-edge', (p) => ({ ...p, occurredAt: '2026-11-12T12:30:00+01:00', localDate: '2026-11-12' })],
      ['no-category', (p) => ({ ...p, suggestion: { ...p.suggestion!, categoryId: 7 } })],
      ['still-learning', (p) => ({ ...p, suggestion: { ...p.suggestion!, sightings: 4, settled: true } })],
      ['new-shape', (p) => ({ ...p, suggestion: { ...p.suggestion!, reasons: [] } })],
    ]
    let payment = everything
    for (const [reason, settle] of peel) {
      expect(paymentNotice(payment, ctx).verdict).toEqual({ ready: false, reason })
      payment = settle(payment)
    }
    expect(paymentNotice(payment, ctx).verdict.ready).toBe(true)
  })
})

describe('what the server can and cannot tell', () => {
  it('calls a merchant new when only the rows typed by hand know it: the suggestion names no description', () => {
    const notice = paymentNotice(listed({}, { description: null, categoryId: null, sightings: 0, settled: false }), ctx)
    expect(notice.verdict).toEqual({ ready: false, reason: 'no-category' })
    expect(notice.name).toBe('SUPERMKT EXAMPLE')
  })

  it('trusts nothing of a suggestion that names no description, whatever else it carries', () => {
    const notice = paymentNotice(listed({}, { description: null }), ctx)
    expect(notice.verdict).toEqual({ ready: false, reason: 'no-category' })
  })

  it('reads a payment no push made by its own fields, and never calls it ready', () => {
    const notice = paymentNotice(listed({ accountId: 3 }, null), ctx)
    expect(notice).toMatchObject({ amountCents: 5730, type: 'expense', name: 'SUPERMKT EXAMPLE' })
    expect(notice.verdict.ready).toBe(false)
  })

  it('never shows a whole bank message as the name', () => {
    const whole = listed({ merchantRaw: 'You paid 57,30 EUR at Supermarket', named: false }, { description: null })
    expect(paymentNotice(whole, ctx).name).toBeNull()
  })

  it.each([
    ['an hour before the end of a calendar month', 1, '2026-11-30T23:00:00+01:00', '2026-11-30', false],
    ['just over an hour before it', 1, '2026-11-30T22:59:00+01:00', '2026-11-30', true],
    ['in the first hour of a month', 1, '2026-12-01T00:59:00+01:00', '2026-12-01', false],
    ['after the first hour of a month', 1, '2026-12-01T01:00:00+01:00', '2026-12-01', true],
    ['near midnight in the middle of a month', 1, '2026-11-12T23:40:00+01:00', '2026-11-12', true],
    ['the night before a rollover day of 25', 25, '2026-11-24T23:40:00+01:00', '2026-11-24', false],
    ['the same night with a rollover day of 1', 1, '2026-11-24T23:40:00+01:00', '2026-11-24', true],
    ['a row with no phone clock, the day before a rollover day', 25, '2026-11-24T22:40:00.000Z', '2026-11-24', false],
    ['a row with no phone clock, mid month', 25, '2026-11-12T22:40:00.000Z', '2026-11-12', true],
  ])('a payment %s (rollover day %i)', (_name, rolloverDay, occurredAt, localDate, ready) => {
    // The push arrived as the payment was made, so only the payment's own time of day is in question.
    const createdAt = new Date(occurredAt).toISOString()
    expect(verdictOf({ occurredAt, localDate, createdAt }, {}, { ...ctx, rolloverDay })).toEqual(
      ready ? { ready: true, type: 'expense', category: 'Groceries' } : { ready: false, reason: 'month-edge' },
    )
  })

  it('counts the day a late push arrived as a day the bank might book it on', () => {
    const late = { occurredAt: '2026-11-30T12:00:00+01:00', localDate: '2026-11-30' }
    expect(verdictOf({ ...late, createdAt: '2026-11-30T23:30:00.000Z' })).toEqual({
      ready: false,
      reason: 'month-edge',
    })
    expect(verdictOf({ ...late, createdAt: '2026-11-30T11:00:05.000Z' }).ready).toBe(true)
  })

  it('finds no edge for a day the bank itself wrote', () => {
    // Reported ten minutes past midnight for the day before: an edge by the clock, but the bank named the day.
    expect(verdictOf({ occurredAt: '2026-12-01T00:10:00+01:00', localDate: '2026-11-30' }).ready).toBe(true)
  })

  it('never calls ready a payment the bank announced for a later day, and gives that day', () => {
    // Ten minutes before midnight for the next day, an hour ahead for the day after, and a week ahead.
    for (const [occurredAt, localDate] of [
      ['2026-11-29T23:50:00+01:00', '2026-11-30'],
      ['2026-11-29T23:50:00-05:00', '2026-12-01'],
      ['2026-11-23T09:00:00+01:00', '2026-11-30'],
    ] as const) {
      expect(verdictOf({ occurredAt, localDate })).toEqual({ ready: false, reason: 'announced', due: localDate })
    }
    // It comes before a question of "Same payment?" and every other reason, as the row's note does.
    const same = { other: { payment: 'rec-2' }, stays: 'other', why: 'newer' as never } as const
    expect(
      verdictOf(
        { occurredAt: '2026-11-29T23:50:00+01:00', localDate: '2026-11-30', currency: 'USD', samePayment: same },
        { categoryId: null, sightings: 1, settled: false },
      ),
    ).toEqual({ ready: false, reason: 'announced', due: '2026-11-30' })
    // A card bill is still asked about first: the row offers to mark its statement paid.
    const bill = { looked: true, remembered: null, moneyLeft: true, cards: [card({ amountNear: 'to-pay' })] }
    expect(verdictOf({ occurredAt: '2026-11-29T23:50:00+01:00', localDate: '2026-11-30', cardBill: bill })).toEqual({
      ready: false,
      reason: 'card-bill',
    })
  })

  it('asks about a card bill by amount when the push says money left, since it cannot see a monthly series', () => {
    const near = { looked: true, remembered: null, cards: [card({ amountNear: 'to-pay' })] }
    expect(verdictOf({ cardBill: { ...near, moneyLeft: true } })).toEqual({ ready: false, reason: 'card-bill' })
    expect(verdictOf({ cardBill: { ...near, moneyLeft: false } }).ready).toBe(true)
  })

  it('does not call a remembered card bill ready to add: the row marks a statement paid instead', () => {
    const remembered = { looked: true, remembered: 5, moneyLeft: true, cards: [card({ amountNear: 'to-pay' })] }
    expect(verdictOf({ cardBill: remembered })).toEqual({ ready: false, reason: 'card-bill' })
  })

  it('leaves a payment the card-bill rules do not look at alone', () => {
    const unlooked = { looked: false, remembered: null, moneyLeft: true, cards: [card({ byName: true })] }
    expect(verdictOf({ cardBill: unlooked }).ready).toBe(true)
  })
})

describe('a monthly series the payment fits', () => {
  it('leaves one tap alone when the person’s own name for the merchant already is the series’ name', () => {
    const named = one({ description: 'SUPERMARKET', categoryId: 9 })
    expect(paymentNotice(listed(), ctx, named).verdict).toEqual({ ready: true, type: 'expense', category: 'Groceries' })
  })

  it('reads the type the series would fill, for the reason and for which way the money counts', () => {
    const income = paymentNotice(listed(), ctx, one({ type: 'income' }))
    expect(income).toMatchObject({
      type: 'income',
      verdict: { ready: false, reason: 'monthly-in' },
    })
  })

  it('calls the payment by the series that fills it, as the row does, and by the person’s own name otherwise', () => {
    expect(paymentNotice(listed(), ctx, one()).name).toBe(fit().description)
    expect(paymentNotice(listed(), ctx, one({ description: 'supermarket' })).name).toBe('Supermarket')
    expect(paymentNotice(listed(), ctx, { kind: 'choose', series: [fit(), fit()] }).name).toBe('Supermarket')
  })

  it('takes the series’ account only when the push named none and showed no card to ask about', () => {
    const noAccount = { accountId: null }
    expect(paymentNotice(listed({}, noAccount), ctx, one()).verdict).toEqual({ ready: false, reason: 'monthly' })
    expect(paymentNotice(listed({ card: { digits: '4321' } }, noAccount), ctx, one()).verdict).toEqual({
      ready: false,
      reason: 'no-account',
    })
    expect(paymentNotice(listed({}, noAccount), ctx, one({ accountId: 4 })).verdict).toEqual({
      ready: false,
      reason: 'no-account',
    })
  })

  it('says "monthly bill?" before "new name" and "no merchant" once a series names the payment, as the row does', () => {
    const unknown = { description: null, categoryId: null, sightings: 0, settled: false }
    expect(paymentNotice(listed({}, unknown), ctx, one()).verdict).toEqual({ ready: false, reason: 'monthly' })
    expect(paymentNotice(listed({ merchantRaw: null }, unknown), ctx, one()).verdict).toEqual({
      ready: false,
      reason: 'monthly',
    })
  })

  it('does not ask about a card bill by amount for a payment a series fits', () => {
    const near = { looked: true, remembered: null, moneyLeft: true, cards: [card({ amountNear: 'to-pay' })] }
    expect(paymentNotice(listed({ cardBill: near }), ctx).verdict).toEqual({ ready: false, reason: 'card-bill' })
    expect(paymentNotice(listed({ cardBill: near }), ctx, one()).verdict).toEqual({ ready: false, reason: 'monthly' })
  })

  it('still asks about the card bill when the fit asks for nothing itself: that series may be stopped on a device', () => {
    const near = { looked: true, remembered: null, moneyLeft: true, cards: [card({ amountNear: 'to-pay' })] }
    const own = one({ description: 'Supermarket' })
    expect(paymentNotice(listed(), ctx, own).verdict.ready).toBe(true)
    expect(paymentNotice(listed({ cardBill: near }), ctx, own).verdict).toEqual({ ready: false, reason: 'card-bill' })
  })
})

describe('the series a page of payments is matched with', () => {
  const charges = (
    description: string,
    amountCents: number,
    over: Partial<RecurringSeries> = {},
  ): RecurringSeries => ({
    label: description,
    accountId: 3,
    categoryId: 9,
    type: 'expense',
    amountCents,
    newestAmounts: [amountCents, amountCents, amountCents],
    newestDates: ['2026-08-12', '2026-09-12', '2026-10-12'],
    olderGaps: [],
    budgetMonths: ['2026-08', '2026-09', '2026-10'],
    budgetOffsets: [0, 0, 0],
    ...over,
  })

  it('finds the series a payment fits by the match the review card runs, and leaves the others ready', () => {
    const page = [listed(), listed({ id: 'rec-2' }, { amountCents: 1890 })]
    const [fitted, other] = paymentNotices(page, ctx, [charges('Video Stream', 5730)])
    expect(fitted?.verdict).toEqual({ ready: false, reason: 'monthly' })
    expect(other?.verdict.ready).toBe(true)
  })

  it('finds none with no series, a series of another price, or one whose day is far off', () => {
    const far = charges('Video Stream', 5730, { newestDates: ['2026-08-25', '2026-09-25', '2026-10-25'] })
    for (const series of [[], [charges('Video Stream', 5731)], [far]]) {
      expect(paymentNotices([listed()], ctx, series)[0]?.verdict.ready).toBe(true)
    }
  })

  it('asks which of two it is, and whether it moved for one paid from another account', () => {
    const two = [charges('Music Plan', 5730), charges('Cloud Box', 5730)]
    expect(paymentNotices([listed()], ctx, two)[0]?.verdict).toEqual({ ready: false, reason: 'which-monthly' })
    const elsewhere = [charges('Supermarket', 5730, { accountId: 4 })]
    expect(paymentNotices([listed()], ctx, elsewhere)[0]?.verdict).toEqual({ ready: false, reason: 'moved-account' })
  })

  it('names the series that is due when the person’s name for it is another live series, and asks which when both are due', () => {
    const elsewhere = { newestDates: ['2026-08-25', '2026-09-25', '2026-10-25'] }
    const far = [charges('Video Stream', 5730), charges('Supermarket', 4990, elsewhere)]
    expect(paymentNotices([listed()], ctx, far)[0]?.verdict).toEqual({ ready: false, reason: 'monthly' })
    const both = [charges('Video Stream', 5730), charges('Supermarket', 4990)]
    expect(paymentNotices([listed()], ctx, both)[0]?.verdict).toEqual({ ready: false, reason: 'which-monthly' })
  })

  it('asks about both of two payments that fit one month’s charge: the device may hold only one of them', () => {
    const page = [listed({ id: 'older', localDate: '2026-11-11', occurredAt: '2026-11-11T12:30:00+01:00' }), listed()]
    expect(paymentNotices(page, ctx, [charges('Video Stream', 5730)]).map((n) => n.verdict)).toEqual([
      { ready: false, reason: 'monthly' },
      { ready: false, reason: 'monthly' },
    ])
  })
})

describe('how the waiting payments split', () => {
  const notice = (
    id: string,
    amountCents: number | null,
    over: Partial<PaymentNotice> = {},
  ): PaymentNotice => ({
    id,
    amountCents,
    currency: 'EUR',
    name: 'Shop',
    type: 'expense',
    twice: false,
    verdict: { ready: true, type: 'expense', category: 'Groceries' },
    ...over,
  })
  const look = (reason: Exclude<NoticeReason, 'announced'> = 'new-merchant') => ({
    verdict: { ready: false, reason } as const,
  })

  it('counts each side and adds money out and money in apart', () => {
    const split = noticeSplit([
      notice('a', 5730),
      notice('b', 1890, look()),
      notice('c', 320_000, { type: 'income' }),
      notice('d', 124_900),
      notice('e', 1500, { type: 'refund', ...look('new-shape') }),
    ])
    expect(split).toMatchObject({ ready: 3, look: 2, outCents: 5730 + 1890 + 124_900, inCents: 320_000 + 1500 })
    expect(split.onlyLook).toBeNull()
  })

  it('names the payment that needs a look only when exactly one does', () => {
    const one = notice('b', 1890, look())
    expect(noticeSplit([notice('a', 5730), one]).onlyLook).toBe(one)
    expect(noticeSplit([one]).onlyLook).toBe(one)
    expect(noticeSplit([notice('a', 5730)]).onlyLook).toBeNull()
  })

  it('leaves out of the money what cannot be added up, and counts it all the same', () => {
    const split = noticeSplit([
      notice('a', 5730),
      notice('usd', 1820, { currency: 'USD', ...look('foreign') }),
      notice('none', null, look('no-amount')),
      notice('zero', 0, look('zero-amount')),
      notice('typeless', 900, { type: null, ...look('pick-type') }),
    ])
    expect(split).toMatchObject({ ready: 1, look: 4, outCents: 5730, inCents: 0 })
  })

  it('counts two that may be one payment once, leaving out the one a yes removes', () => {
    const pair = [
      notice('kept', 4000, look('same-payment')),
      notice('goes', 4000, { twice: true, ...look('same-payment') }),
    ]
    expect(noticeSplit(pair)).toMatchObject({ ready: 0, look: 2, outCents: 4000 })
  })

  it('is all zeros for nothing', () => {
    expect(noticeSplit([])).toEqual({ ready: 0, look: 0, outCents: 0, inCents: 0, onlyLook: null })
  })

  it('marks as counted twice only the one a yes removes', () => {
    const stays = (which: 'this' | 'other') =>
      paymentNotice(listed({ samePayment: { other: { payment: 'x' }, stays: which, why: 'newer' as never } }), ctx)
        .twice
    expect([stays('this'), stays('other')]).toEqual([false, true])
  })
})
