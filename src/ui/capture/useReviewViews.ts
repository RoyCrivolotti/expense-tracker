import { useLayoutEffect, useMemo, useState } from 'react'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { waitingTotals } from '#src/domain/capture/totals.ts'
import { useStoppedSuggestions } from '../tabs/stoppedSuggestions'
import type { ExpenseModel } from '../useExpenseData'
import { useHistoryWatch } from '../useHistoryWatch'
import { judgedOnPaidDay } from './reviewCardBill'
import { describeRecommendation, type ReviewView } from './reviewFields'
import { seriesHintsOf } from './reviewSeries'
import { pairsOf, seated, seatsOf } from './samePair'
import { WaitingList } from './waitingList'
import { aheadLast } from './announcedGroup'

/** A payment as the totals read it: the amount and type the person sees, not the push's first reading. */
const counted = (view: ReviewView) => ({
  id: view.rec.id,
  amountCents: view.amountCents,
  currency: view.rec.currency,
  suggestedType: view.type,
})

/**
 * The payments as the seven fields, each with what the monthly series say it may be. The series are the recurring
 * card's, so the card reads the whole history the way it does, and leaves out the series the person stopped there.
 */
export function useReviewViews(
  items: readonly RecommendationInfo[],
  model: ExpenseModel,
  different: ReadonlyMap<string, readonly [string, string]>,
  today: string,
) {
  const merchants = useMemo(() => buildMerchantIndex(model.dataset.transactions), [model.dataset.transactions])
  useHistoryWatch(model)
  const { stopped } = useStoppedSuggestions()
  const hints = useMemo(() => seriesHintsOf(items, model, merchants, stopped), [items, model, merchants, stopped])
  const { views, pairs, under, totals } = useMemo(() => {
    const described = items.map((r) => describeRecommendation(r, model, merchants, hints.get(r.id)))
    const listed = judgedOnPaidDay(described, pairsOf(described))
    const pairs = pairsOf(listed)
    const under = seatsOf(listed, pairs, different.values())
    const goes = new Set([...pairs].flatMap(([id, pair]) => (pair.kept ? [] : [id])))
    return {
      views: aheadLast(seated(listed, under), under, today),
      pairs,
      under,
      totals: waitingTotals(listed.map(counted), goes),
    }
  }, [items, model, merchants, hints, different, today])
  // An open form reads the latest views when it moves on, not the ones it started with. Set before paint, so its
  // counter never shows a payment just put aside.
  const [list] = useState(() => new WaitingList())
  useLayoutEffect(() => list.set(views, pairs), [list, views, pairs])
  const describe = (
    rec: RecommendationInfo,
    hint = hints.get(rec.id),
  ) => describeRecommendation(rec, model, merchants, hint)
  return { views, pairs, under, totals, list, describe }
}
