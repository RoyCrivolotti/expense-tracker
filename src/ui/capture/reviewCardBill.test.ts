import { describe, expect, it } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { billRec, statement, type BillWorld } from '#src/testing/cardBillKit.ts'
import { makeReviewModel, makeSeriesModel, pushAt } from '#src/testing/reviewKit.ts'
import { describeRecommendation, type ReviewView } from './reviewFields'
import { differenceLine, monthName } from './cardBillText'
import {
  judgedOnPaidDay,
  markedToast,
  markPaidLabel,
  notCardBillAnswered,
  paidOnOf,
  readyMarking,
  sameBillRows,
  statementShown,
} from './reviewCardBill'
import { rowButton } from './reviewRowText'
import { seriesHintsOf } from './reviewSeries'
import { whyReasons } from './reviewWhy'

const model = makeReviewModel()
const merchants = buildMerchantIndex(model.dataset.transactions)
let n = 0
const nextId = () => `0b0c0d0e-1111-4222-8333-${String(++n).padStart(12, '0')}`
const view = (
  over: Partial<RecommendationInfo> = {},
  world: BillWorld = {},
): ReviewView => describeRecommendation(billRec({ id: nextId(), ...over }, world), model, merchants)

/** October on Travel Credit, 1.000,00 € logged and not paid. */
const OCTOBER = [statement(2, '2026-10', 100000)]

describe('what the review does about a possible card bill', () => {
  it.each([
    ['equal to the statement', 100000, 'ask'],
    ['19.99% above', 119990, 'ask'],
    ['exactly 20% above', 120000, 'ask'],
    ['just over 20% above', 120001, 'none'],
    ['exactly 20% below', 80000, 'ask'],
    ['just over 20% below', 79999, 'none'],
  ])('by amount, %s', (_, amountCents, kind) => {
    expect(view({ amountCents }, { statements: OCTOBER }).cardBill.kind).toBe(kind)
  })

  it('asks by amount only when the push says money left', () => {
    expect(view({}, { minus: false }).cardBill.kind).toBe('none')
    expect(view({}, { minus: null }).cardBill.kind).toBe('none')
    // A bill the bank announced for a later day left no minus, and is asked about all the same.
    const announced = { localDate: '2026-11-05', occurredAt: pushAt(2026, 11, 2, 10, 2) }
    expect(view(announced, { minus: false }).cardBill.kind).toBe('ask')
  })

  it('asks by name whatever the amount and the sign', () => {
    const named = view({ merchantRaw: 'TRAVEL CARDS', amountCents: 5000 }, { minus: false })
    expect(named.cardBill).toEqual({ kind: 'ask', accountId: 2 })
  })

  it('never asks about a word shorter than three letters, filler, or a word of a debit account', () => {
    expect(view({ merchantRaw: 'TARJETA CREDITO', amountCents: 5000 }).cardBill.kind).toBe('none')
    expect(view({ merchantRaw: 'MAIN STREET SHOP', amountCents: 5000 }).cardBill.kind).toBe('none')
  })

  it('asks which card when two fit, and offers only those', () => {
    const both = view({}, { statements: [...OCTOBER, statement(4, '2026-10', 95000)] })
    expect(both.cardBill).toEqual({ kind: 'which', accountIds: [2, 4] })
    const byNameAndAmount = view(
      { merchantRaw: 'GARDEN CENTRE' },
      { statements: [...OCTOBER, statement(4, '2026-10', 300)] },
    )
    expect(byNameAndAmount.cardBill).toEqual({ kind: 'which', accountIds: [2, 4] })
  })

  it('has nothing to ask with no unpaid statement and no name', () => {
    expect(view({}, { statements: [] }).cardBill.kind).toBe('none')
    expect(view({}, { statements: [statement(2, '2026-10', 0)] }).cardBill.kind).toBe('none')
  })

  it('is one tap for a remembered sender in range, and asks out of range or on an edge', () => {
    const remembered: BillWorld = { answers: [['PAGO RECIBO EJEMPLO', { answer: 'yes', accountId: 2 }]] }
    expect(view({}, remembered).cardBill).toEqual({ kind: 'ready', accountId: 2 })
    expect(view({ amountCents: 150000 }, remembered).cardBill).toEqual({ kind: 'ask', accountId: 2 })
    // 23:30 on the last day of the month: the bank may book it on the 1st, in another budget month.
    const edge = { localDate: '2026-10-31', occurredAt: pushAt(2026, 10, 31, 23, 30) }
    expect(view(edge, { ...remembered, statements: [statement(2, '2026-09', 100000)] }).cardBill).toEqual({
      kind: 'ask',
      accountId: 2,
    })
  })

  it('stops asking for a remembered no, or a payment answered no', () => {
    expect(view({}, { answers: [['PAGO RECIBO EJEMPLO', { answer: 'no' }]] }).cardBill.kind).toBe('none')
    expect(view({}, { notCardBill: true }).cardBill.kind).toBe('none')
    expect(view({ merchantRaw: 'TRAVEL CARDS' }, { notCardBill: true }).cardBill.kind).toBe('none')
  })

  it('never asks about money in, another currency, a purchase on the card or a person with no deferred card', () => {
    expect(view({ suggestedType: 'income' }).cardBill.kind).toBe('none')
    expect(view({ currency: 'USD' }).cardBill.kind).toBe('none')
    expect(view({ accountId: 2 }).cardBill.kind).toBe('none')
    const noCard = view({}, { accounts: [{ id: 1, name: 'Main Debit', settlement: 'immediate', active: true }] })
    expect(noCard.rec.cardBill).toBeNull()
    expect(noCard.cardBill.kind).toBe('none')
  })

  it('leaves a monthly payment to its series, so its amount does not ask', () => {
    const series = makeSeriesModel()
    const seriesMerchants = buildMerchantIndex(series.dataset.transactions)
    const read = (fits: boolean) => {
      const rec = billRec(
        { id: nextId(), merchantRaw: 'PAYPROC*XY 77', amountCents: 1299, localDate: '2026-11-10' },
        { statements: [statement(2, '2026-10', 1299)] },
      )
      const hint = fits ? seriesHintsOf([rec], series, seriesMerchants, {}).get(rec.id) : undefined
      return describeRecommendation(rec, series, seriesMerchants, hint)
    }
    expect(read(true).hint).not.toBeNull()
    expect(read(true).cardBill.kind).toBe('none')
    expect(read(false).cardBill.kind).toBe('ask')
  })

  it('is never added by a tap while it may be a card bill, and says why it needs a look', () => {
    const asked = view()
    expect(asked.oneTap).toBe(false)
    expect(whyReasons(asked, undefined, '2026-11-02')).toContain('it may be a card bill')
    const ordinary = view({}, { statements: [] })
    expect(whyReasons(ordinary, undefined, '2026-11-02')).not.toContain('it may be a card bill')
  })

  it('is never added by a tap for a known sender whose payment nothing else puts in doubt', () => {
    const known = view({
      suggestion: {
        description: 'Example bill',
        categoryId: 1,
        type: 'expense',
        accountId: 1,
        amountCents: 100000,
        sightings: 3,
        settled: true,
        reasons: [],
      },
    })
    expect([known.cardBill.kind, known.reasons, known.oneTap, rowButton(known)]).toEqual(['ask', [], false, 'review'])
  })
})

describe('the statement the block talks about', () => {
  const card = (
    toPay: number | null,
    paid: number | null,
  ) => ({
    toPay: toPay === null ? null : { yearMonth: '2026-11', totalCents: toPay },
    paid: paid === null ? null : { yearMonth: '2026-10', totalCents: paid, paidOn: '2026-11-01' },
  })

  it('is the one to pay, unless the amount is near one just marked paid and not near it', () => {
    expect(statementShown(card(100000, null), 100000).kind).toBe('to-pay')
    expect(statementShown(card(5000, 100000), 100000).kind).toBe('paid')
    expect(statementShown(card(100000, 100000), 100000).kind).toBe('to-pay')
    expect(statementShown(card(5000, 60000), 100000).kind).toBe('to-pay')
    expect(statementShown(card(null, 60000), 100000).kind).toBe('paid')
    expect(statementShown(card(null, null), 100000).kind).toBe('nothing')
  })

  it('says how the charge compares with what is logged', () => {
    expect(differenceLine(102500, 100000, EU_MONEY_FORMAT)).toBe(
      'The bank charged 25,00 € more. Some purchases may not be logged.',
    )
    expect(differenceLine(99999, 100000, EU_MONEY_FORMAT)).toBe(
      'The bank charged 0,01 € less. A refund may be missing, or a purchase logged twice.',
    )
    expect(differenceLine(100000, 100000, EU_MONEY_FORMAT)).toBe('Matches what you logged.')
  })

  it('names the month in full', () => {
    expect(monthName('2026-12')).toBe('December')
    expect(monthName('2027-01')).toBe('January')
  })
})

describe('the other payments that may be the same bill', () => {
  const at = (
    d: number,
    over: Partial<RecommendationInfo> = {},
  ) => view({ localDate: `2026-11-${String(d).padStart(2, '0')}`, occurredAt: pushAt(2026, 11, d), ...over })

  it('are money out of the same amount in euros within three days either side', () => {
    const own = at(5)
    const rows = [
      at(2),
      at(8),
      at(1),
      at(9),
      at(6, { amountCents: 100001 }),
      at(6, { suggestedType: 'income' }),
      at(6, { suggestedType: 'refund' }),
      at(6, { suggestedType: 'investment' }),
      at(6, { currency: 'USD' }),
      at(6, { suggestedType: null }),
    ]
    const found = sameBillRows(own, [own, ...rows], undefined)
    expect(found.map((v) => v.rec.id)).toEqual([rows[0]!.rec.id, rows[1]!.rec.id, rows[9]!.rec.id])
  })

  it('take the other half of a pair whatever its day, and at most ten', () => {
    const own = at(5)
    const far = at(20)
    expect(sameBillRows(own, [own, far], { role: 'charge', other: far })).toEqual([far])
    const many = Array.from({ length: 12 }, () => at(5))
    expect(sameBillRows(own, [own, ...many], undefined)).toHaveLength(10)
  })
})

describe('what is marked and said', () => {
  const remembered: BillWorld = { answers: [['PAGO RECIBO EJEMPLO', { answer: 'yes', accountId: 2 }]] }

  it('marks the statement to pay on the charge day for a pair, with the others ticked', () => {
    const notice = view({ localDate: '2026-11-05', occurredAt: pushAt(2026, 11, 2, 10, 2) }, remembered)
    const charge = view({ localDate: '2026-11-04', occurredAt: pushAt(2026, 11, 4) })
    const pair = { role: 'announcement' as const, other: charge }
    expect(paidOnOf(notice, pair)).toBe('2026-11-04')
    expect(paidOnOf(charge, { role: 'charge', other: notice })).toBe('2026-11-04')
    const ready = readyMarking(notice, [notice, charge], pair)
    expect(ready?.marking).toEqual({
      accountId: 2,
      statement: { yearMonth: '2026-10', paidOn: '2026-11-04' },
      with: [charge.rec.id],
    })
    expect(ready?.message).toBe(
      'Travel Credit October marked paid · 4 Nov\nNot added as an expense. To undo later, mark the statement as due.',
    )
  })

  it("judges a notice on its charge's budget-month edge, not its own day", () => {
    // Announced on 30 Oct for 1 Nov; the charge came at 00:10 on the 1st, which the bank may book on 31 Oct.
    const notice = view({ localDate: '2026-11-01', occurredAt: pushAt(2026, 10, 30, 10, 2) }, remembered)
    const charge = view({ localDate: '2026-11-01', occurredAt: pushAt(2026, 11, 1, 0, 10) }, remembered)
    expect([notice.cardBill.kind, notice.edgeDays, charge.edgeDays]).toEqual(['ready', [], ['2026-10-31']])

    const pairs = new Map([
      [notice.rec.id, { role: 'announcement' as const, other: charge }],
      [charge.rec.id, { role: 'charge' as const, other: notice }],
    ])
    const [judged] = judgedOnPaidDay([notice, charge], pairs)

    expect(judged!.cardBill).toEqual({ kind: 'ask', accountId: 2 })
    expect(judged!.oneTap).toBe(false)
    expect(readyMarking(judged!, [judged!, charge], pairs.get(notice.rec.id))).toBeNull()
    // A charge clear of the edge leaves the notice as it was.
    const calm = view({ localDate: '2026-11-01', occurredAt: pushAt(2026, 11, 1, 12) }, remembered)
    expect(calm.edgeDays).toEqual([])
    const quiet = new Map([[notice.rec.id, { role: 'announcement' as const, other: calm }]])
    expect(judgedOnPaidDay([notice], quiet)[0]!.cardBill).toEqual({ kind: 'ready', accountId: 2 })
  })

  it('is not ready for a payment only asked about', () => {
    expect(readyMarking(view(), [], undefined)).toBeNull()
  })

  it('says which statement before the tap, and what went with no statement written', () => {
    expect(markPaidLabel('Travel Credit', '2026-12', 220513, EU_MONEY_FORMAT)).toBe(
      'Mark Travel Credit December paid, 2.205,13 €',
    )
    expect(markedToast('Travel Credit', '2026-12', '2026-12-02')).toContain('Travel Credit December marked paid')
  })

  it('stops asking here once answered no, until the list is read again', () => {
    const rec = billRec({ id: nextId() })
    expect(notCardBillAnswered(rec, new Set([rec.id])).cardBill?.looked).toBe(false)
    expect(notCardBillAnswered(rec, new Set())).toBe(rec)
    const none = billRec({ id: nextId() }, { accounts: [] })
    expect(notCardBillAnswered(none, new Set([none.id]))).toBe(none)
  })
})
