import { describe, expect, it } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { askedAgainst, makeRecommendation, makeReviewModel, makeSeriesModel, pushAt } from '#src/testing/reviewKit.ts'
import { describeRecommendation } from './reviewFields'
import { introOf } from './reviewIntro'
import { seriesHintsOf } from './reviewSeries'
import { arrivedLabel, whyReasons } from './reviewWhy'

const TODAY = '2026-11-10'
const model = makeReviewModel()
const merchants = buildMerchantIndex(model.dataset.transactions)
const view = (over: Partial<RecommendationInfo> = {}) =>
  describeRecommendation(makeRecommendation(over), model, merchants)
const MOVEMENT = 'Example Bank alert: 43,80 EUR today'

/** A bill of 62,15 announced on 19 Nov for the 23rd. Invented data. */
const notice = view({
  id: 'notice',
  merchantRaw: 'Heads up: 62,15 EUR is due next',
  amountCents: 6215,
  localDate: '2026-11-23',
  occurredAt: pushAt(2026, 11, 19, 10, 2),
})
const REFUND = 'a message like this one was saved as a refund before. If you paid this, choose Expense'
const ENTRY = askedAgainst({ transactionId: 7, description: 'Lunch', date: '2026-11-10' })

describe('why a payment needs a look', () => {
  it('is nothing for a payment with nothing in doubt', () => {
    expect(whyReasons(view(), TODAY)).toEqual([])
  })

  it.each<[string, Partial<RecommendationInfo>, string]>([
    ['no merchant', { merchantRaw: MOVEMENT }, "the bank's message names no merchant"],
    ['no amount', { amountCents: null }, "the bank's message had no amount"],
    ['a zero amount', { amountCents: 0 }, 'the amount came through as zero'],
    ['another currency', { currency: 'USD' }, 'it is not in euros'],
    ['no direction', { suggestedType: null }, 'it looks like your own money moving, so the type is yours to pick'],
    ['an investment', { suggestedType: 'investment' }, 'it looks like an investment, which is yours to confirm'],
    ['a refund', { suggestedType: 'refund' }, REFUND],
    ['no account', { accountId: null }, 'it has no account yet'],
    [
      'a card not linked',
      { accountId: null, card: { source: 'bank', digits: '0000' } },
      'the number is not linked to an account yet',
    ],
    [
      'a budget month edge',
      { localDate: '2026-10-31', occurredAt: pushAt(2026, 10, 31, 23, 48) },
      'it is close to the edge of a budget month',
    ],
  ])('says so for %s', (_name, over, sentence) => {
    expect(whyReasons(view(over), TODAY)).toContain(sentence)
  })

  it('says a shop with nothing saved has no category yet and nothing under its name, in that order', () => {
    expect(whyReasons(view({ merchantRaw: 'KIOSCO EJEMPLO' }), TODAY)).toEqual([
      'it has no category yet',
      "you have not saved anything under the bank's name for this shop yet",
    ])
  })

  it('says what the person’s history says: a kind of message never added, a re-read amount, a name not settled', () => {
    const suggested = (
      reasons: Array<'new-shape' | 'amount-relearned'>,
      settled = true,
    ) =>
      view({
        suggestion: {
          description: 'Hardware shop',
          categoryId: 2,
          type: 'expense',
          accountId: 1,
          amountCents: 1250,
          sightings: 3,
          settled,
          reasons,
        },
      })
    expect(whyReasons(suggested(['new-shape']), TODAY)).toEqual([
      'you have not added a payment from this kind of message yet',
    ])
    expect(whyReasons(suggested(['amount-relearned']), TODAY)).toEqual([
      'the amount was read from another place in the message than before',
    ])
    expect(whyReasons(suggested([], false), TODAY)).toEqual(['you have named this merchant in more than one way'])
  })

  it('says a suggested refund last, whatever else is in doubt, so what to do about it ends the paragraph', () => {
    const doubtful = view({ suggestedType: 'refund', merchantRaw: 'KIOSCO EJEMPLO', accountId: null })
    const said = whyReasons(doubtful, TODAY)
    expect(said).toHaveLength(4)
    expect(said.at(-1)).toBe(REFUND)
  })

  it('says a bill the bank announced has not happened yet until its day comes, then that its charge may follow', () => {
    const later = view({ localDate: '2026-11-15', occurredAt: pushAt(2026, 11, 10, 10, 2) })
    expect(whyReasons(later, TODAY)).toEqual(['the bank announced it for Sun 15 Nov, so the money has not moved yet'])
    expect(whyReasons(later, '2026-11-14')).toEqual([
      'the bank announced it for Sun 15 Nov, so the money has not moved yet',
    ])
    for (const today of ['2026-11-15', '2026-11-30'])
      expect(whyReasons(later, today)).toEqual([
        'the bank announced it for Sun 15 Nov, and its charge may still come in a notice of its own',
      ])
  })

  it('says what the monthly payments say: matched for the first time, or one of two', () => {
    const seriesModel = makeSeriesModel()
    const index = buildMerchantIndex(seriesModel.dataset.transactions)
    const read = (over: Partial<RecommendationInfo>) => {
      const rec = makeRecommendation({ merchantRaw: 'PAYPROC*XY 77', ...over })
      return describeRecommendation(rec, seriesModel, index, seriesHintsOf([rec], seriesModel, index, {}).get(rec.id))
    }
    expect(
      whyReasons(read({ amountCents: 1299, localDate: '2026-11-11', occurredAt: pushAt(2026, 11, 11) }), TODAY),
    ).toEqual(['it was matched to a monthly payment for the first time'])
    expect(
      whyReasons(read({ amountCents: 999, localDate: '2026-11-14', occurredAt: pushAt(2026, 11, 14) }), TODAY),
    ).toContain('it could be either of two monthly payments')
  })

  it('says what a name usually costs when it is a monthly charge of another price, in the app’s way of writing money', () => {
    const seriesModel = makeSeriesModel()
    const index = buildMerchantIndex(seriesModel.dataset.transactions)
    const rec = makeRecommendation({
      merchantRaw: 'PAYPROC*XY 77',
      amountCents: 4520,
      suggestion: {
        description: 'Video Stream',
        categoryId: 2,
        type: 'expense',
        accountId: 1,
        amountCents: 4520,
        sightings: 3,
        settled: true,
        reasons: [],
      },
    })
    const read = describeRecommendation(
      rec,
      seriesModel,
      index,
      seriesHintsOf([rec], seriesModel, index, {}).get(rec.id),
    )
    expect(read.usualCents).toBe(1299)
    expect(whyReasons(read, TODAY)).toEqual(['Video Stream is usually 12,99\u00a0€'])
    expect(whyReasons(read, TODAY, { ...EU_MONEY_FORMAT, symbol: '$' })).toEqual([
      'Video Stream is usually 12,99\u00a0$',
    ])
    expect(introOf(read, EU_MONEY_FORMAT, TODAY).reasons).toEqual(whyReasons(read, TODAY))
  })

  it('says a name comes from another spelling of the merchant, with the name', () => {
    const suggestion = {
      description: 'Bakery',
      categoryId: 2,
      type: 'expense' as const,
      accountId: 1,
      amountCents: 1250,
      sightings: 3,
      settled: false,
      reasons: [],
      otherSpelling: true,
    }
    expect(whyReasons(view({ merchantRaw: 'PAYCO*BAKERY NORTE', suggestion }), TODAY)).toEqual([
      "it may be Bakery, which you saved under another spelling of this merchant's name",
    ])
  })

  it('leaves "Same payment?" to the question under it', () => {
    const match = view({ samePayment: ENTRY })
    expect(match.reasons).toContain('same-payment')
    expect(whyReasons(match, TODAY)).toEqual([])
  })
})

describe('what the review view opens with', () => {
  it('says when the message arrived: the payment’s own time, or the arrival of a message that named another day', () => {
    expect(arrivedLabel(view())).toBe('Tue 10 Nov, 09:41')
    expect(arrivedLabel(notice)).toBe('Thu 19 Nov, 10:02')
    expect(arrivedLabel(view({ occurredAt: '2026-11-10T08:41:07Z' }))).toBe('Tue 10 Nov')
  })

  it('shows the push’s own text, cleaned, before the text the payment was read from', () => {
    const message = 'Card used: 12,50 EUR‮ for\n CAFE EXAMPLE'
    expect(introOf(view({ message }), EU_MONEY_FORMAT, TODAY).message).toBe('Card used: 12,50 EUR for CAFE EXAMPLE')
    expect(introOf(view({ message: null }), EU_MONEY_FORMAT, TODAY).message).toBe('CAFE EXAMPLE 0042')
    expect(introOf(view({ merchantRaw: null }), EU_MONEY_FORMAT, TODAY).message).toBeNull()
  })

  it('carries the reasons, and whether a question is asked under them', () => {
    const plain = introOf(view({ merchantRaw: MOVEMENT }), EU_MONEY_FORMAT, TODAY)
    expect(plain).toMatchObject({ arrived: 'Tue 10 Nov, 09:41', notes: [] })
    expect(plain.reasons[0]).toBe("the bank's message names no merchant")
    expect(plain.asked).toBe(false)
    expect(introOf(view({ samePayment: ENTRY }), EU_MONEY_FORMAT, TODAY).asked).toBe(true)
  })

  it('carries the amount the way the row shows it, for the box’s one line while a keyboard is up', () => {
    const amount = (over: Partial<RecommendationInfo>) => introOf(view(over), EU_MONEY_FORMAT, TODAY).amount
    expect(amount({ amountCents: 4380 })).toBe('−43,80 €')
    expect(amount({ amountCents: 185000, suggestedType: 'income' })).toBe('+1.850,00 €')
    expect(amount({ amountCents: 1820, currency: 'USD' })).toMatch(/18[.,]20/)
    expect(amount({ amountCents: null })).toBe('No amount')
  })

  it('leaves out only the reason the question under it already says, and keeps the others', () => {
    expect(introOf(view({ samePayment: ENTRY }), EU_MONEY_FORMAT, TODAY).reasons).toEqual([])
    expect(introOf(view({ samePayment: ENTRY, currency: 'USD' }), EU_MONEY_FORMAT, TODAY).reasons).toEqual([
      'it is not in euros',
    ])
  })
})
