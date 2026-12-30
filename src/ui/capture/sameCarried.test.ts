/** What a payment that takes another notice's merchant says until the list is read again. Invented data. */
import { describe, expect, it } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { suggestFor, type MerchantRow } from '#src/domain/capture/suggestion.ts'
import { makeRecommendation, makeReviewModel } from '#src/testing/reviewKit.ts'
import { describeRecommendation } from './reviewFields'
import { carriedTo, withCarried } from './sameCarried'

const model = makeReviewModel()
const merchants = buildMerchantIndex(model.dataset.transactions)
const TEMPLATE = {
  accepts: 3,
  amountSlot: null,
  amountMark: null,
  type: null,
  typeStreak: 0,
  accountId: null,
  ignoredAt: null,
}
const saves = (
  description: string,
  votes: number,
): MerchantRow => ({ description, categoryId: 1, votes, amountCents: -1, lastSeen: '2026-11-04T10:00:00.000Z' })

const payment = (
  merchantRaw: string,
  exact: MerchantRow[] = [],
  elsewhere: MerchantRow[] = [],
  learned: string | null = null,
) =>
  makeRecommendation({
    merchantRaw,
    suggestion: suggestFor(
      { amountCents: 1250, accountId: 1, suggestedType: 'expense', slots: [] },
      { ...TEMPLATE, type: learned },
      exact,
      elsewhere,
    ),
  })

const reasonsAfterYes = (goes: RecommendationInfo) => {
  const stays = payment('Example Bank alert: 12,50 EUR today')
  const view = describeRecommendation(withCarried(stays, carriedTo(stays, goes) ?? undefined), model, merchants)
  return { name: view.description, reasons: view.reasons, oneTap: view.oneTap }
}

describe('a payment that takes the other notice’s merchant', () => {
  it.each([
    ['saved once', payment('GREEN GROCER', [saves('Grocer', 1)]), 'Grocer', ['saved-once']],
    ['saved twice', payment('GREEN GROCER', [saves('Grocer', 2)]), 'Grocer', []],
    ['saved under another spelling', payment('GREEN GROCER', [], [saves('Grocer', 3)]), 'Grocer', ['new-spelling']],
    ['never saved', payment('GREEN GROCER'), 'GREEN GROCER', ['no-category', 'new-merchant']],
  ])('gives the same reasons as that notice gave: %s', (_name, goes, name, reasons) => {
    const own = describeRecommendation(goes, model, merchants)
    expect(reasonsAfterYes(goes)).toEqual({ name, reasons, oneTap: own.oneTap })
    expect(own.reasons).toEqual(reasons)
  })

  it.each([
    ['a refund by its own wording', 'refund', 'expense', 'refund', ['refund'], false],
    ['an expense beside a refund', 'expense', 'refund', 'expense', [], true],
  ] as const)(
    'keeps its own type, and with it whether one tap may add it: %s',
    (_name, own, theirs, type, reasons, oneTap) => {
      const stays = payment('Example Bank alert: 12,50 EUR today', [], [], own)
      const goes = payment('GREEN GROCER', [saves('Grocer', 2)], [], theirs)
      const view = describeRecommendation(withCarried(stays, carriedTo(stays, goes) ?? undefined), model, merchants)
      expect(view).toMatchObject({ description: 'Grocer', type, reasons, oneTap })
    },
  )
})
