import { describe, expect, it, vi } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { billRec, statement, type BillWorld } from '#src/testing/cardBillKit.ts'
import { makeReviewModel, pushAt } from '#src/testing/reviewKit.ts'
import { cardBillSeed, removedToast } from './cardBillSeed'
import { mayBeCardBill } from './reviewCardBill'
import { describeRecommendation, type ReviewView } from './reviewFields'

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

describe('what the toast says when no statement is written', () => {
  it('says the statement was already paid, or that nothing was', () => {
    expect(
      removedToast('Travel Credit', { kind: 'paid', yearMonth: '2026-11', totalCents: 1, paidOn: '2026-12-01' }),
    ).toBe('Removed as Travel Credit bill\nNot added as an expense. Travel Credit November was already marked paid.')
    expect(removedToast('Travel Credit', { kind: 'nothing' })).toBe(
      'Removed as Travel Credit bill\nNot added as an expense. Nothing was marked paid.',
    )
  })
})

describe("the review view's block", () => {
  const steps = (views: ReviewView[] = []) => ({
    views,
    pair: undefined,
    format: EU_MONEY_FORMAT,
    mark: vi.fn(),
    notCardBill: vi.fn(() => Promise.resolve()),
  })

  it('opens on the card asked about, alone', () => {
    const seed = cardBillSeed(view(), steps())
    expect(seed?.asked).toBe(true)
    expect(seed?.cards.map((c) => c.name)).toEqual(['Travel Credit'])
    expect(seed?.cards[0]?.statement).toEqual({ kind: 'to-pay', yearMonth: '2026-10', totalCents: 100000 })
  })

  it('offers the two cards that fit, or every card when the person says so', () => {
    const which = view({}, { statements: [...OCTOBER, statement(4, '2026-10', 95000)] })
    expect(cardBillSeed(which, steps())?.cards.map((c) => c.accountId)).toEqual([2, 4])
    const quiet = cardBillSeed(view({}, { minus: false }), steps())
    expect(quiet?.asked).toBe(false)
    expect(quiet?.cards.map((c) => c.statement.kind)).toEqual(['to-pay', 'nothing'])
  })

  it('is not offered for money in, another currency, no amount or no deferred card', () => {
    expect(cardBillSeed(view({ suggestedType: 'income' }), steps())).toBeUndefined()
    expect(cardBillSeed(view({ currency: 'USD' }), steps())).toBeUndefined()
    expect(cardBillSeed(view({ amountCents: null }), steps())).toBeUndefined()
    expect(cardBillSeed(view({}, { accounts: [] }), steps())).toBeUndefined()
    expect(mayBeCardBill(view({ suggestedType: null }))).toBe(true)
  })

  it('lists the others with their day, names the merchant only when there is one, and keeps the edge note', () => {
    const own = view()
    const other = view({ localDate: '2026-11-03', occurredAt: pushAt(2026, 11, 3) })
    const seed = cardBillSeed(own, steps([own, other]))
    expect(seed?.others).toEqual([{ id: other.rec.id, label: 'Also remove the other 1.000,00 € waiting (3 Nov)' }])
    expect(seed?.merchant).toBe('PAGO RECIBO EJEMPLO')
    expect(cardBillSeed(view({ merchantRaw: 'Example Bank alert: 1000,00 EUR today' }), steps())?.merchant).toBeNull()
    expect(seed?.notice).toBeUndefined()
    const edge = view(
      { localDate: '2026-10-31', occurredAt: pushAt(2026, 10, 31, 23, 30) },
      { statements: [statement(2, '2026-09', 100000)] },
    )
    expect(cardBillSeed(edge, steps())?.notice?.alternate.date).toBe('2026-11-01')
  })

  it("opened from a notice, offers its charge's day and that day's edge note", () => {
    const notice = view({ localDate: '2026-11-01', occurredAt: pushAt(2026, 10, 30, 10, 2) })
    const charge = view({ localDate: '2026-11-01', occurredAt: pushAt(2026, 11, 1, 0, 10) })

    const seed = cardBillSeed(notice, { ...steps([notice, charge]), pair: { role: 'announcement', other: charge } })

    expect(seed?.paidOn).toBe('2026-11-01')
    expect(seed?.notice?.alternate.date).toBe('2026-10-31')
    expect(cardBillSeed(notice, steps([notice, charge]))?.notice).toBeUndefined()
  })

  it('sends the statement for a card to pay, none for one already paid or with nothing logged', () => {
    const s = steps()
    const own = view()
    const seed = cardBillSeed(own, s)!
    seed.mark(seed.cards[0]!, '2026-11-03', ['x'])
    expect(s.mark).toHaveBeenLastCalledWith(
      own,
      { accountId: 2, statement: { yearMonth: '2026-10', paidOn: '2026-11-03' }, with: ['x'] },
      expect.stringContaining('Travel Credit October marked paid · 3 Nov'),
    )
    seed.mark({ accountId: 4, name: 'Garden Rewards', statement: { kind: 'nothing' } }, '2026-11-03', [])
    expect(s.mark).toHaveBeenLastCalledWith(
      own,
      { accountId: 4, statement: null, with: [] },
      expect.stringContaining('Nothing was marked paid'),
    )
    void seed.notCardBill()
    expect(s.notCardBill).toHaveBeenCalledWith(own)
  })
})
