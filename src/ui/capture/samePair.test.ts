import { expect, it } from 'vitest'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { billRec } from '#src/testing/cardBillKit.ts'
import { askedAgainst, makeReviewModel } from '#src/testing/reviewKit.ts'
import { describeRecommendation } from './reviewFields'
import { askedAbout } from './samePair'

const model = makeReviewModel()
const merchants = buildMerchantIndex(model.dataset.transactions)
const ENTRY = { transactionId: 41, description: 'Card bill', date: '2026-11-02', amountCents: 100000, type: 'expense' }

it('a payment that may be a card’s bill is asked about as that, not as an entry already in the app', () => {
  const bill = describeRecommendation(billRec({ samePayment: askedAgainst(ENTRY) }), model, merchants)
  expect(bill.cardBill.kind).toBe('ask')
  expect(askedAbout(bill, new Map())).toBeNull()
})

it('once adding it was refused for that entry, it is asked about, or it could never be added', () => {
  const refused = { date: '2026-11-02', type: 'expense', amountCents: 100000 }
  const bill = describeRecommendation(billRec({ samePayment: { ...askedAgainst(ENTRY), refused } }), model, merchants)
  expect(askedAbout(bill, new Map())).toEqual({ goes: bill, entry: ENTRY })
})
