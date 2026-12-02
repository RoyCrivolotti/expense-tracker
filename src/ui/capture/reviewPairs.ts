import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { nameForCharge, sameBillPairs, type BillPair } from '#src/domain/capture/pairs.ts'
import { waitingTotals, type WaitingTotals } from '#src/domain/capture/totals.ts'
import type { ReviewView } from './reviewFields'
import type { PairSide } from './reviewWhy'

/** A payment as the pair rule and the totals read it: the amount and type the person sees, not the push's first reading. */
const shown = (view: ReviewView) => ({
  id: view.rec.id,
  amountCents: view.amountCents,
  currency: view.rec.currency,
  suggestedType: view.type,
  occurredAt: view.rec.occurredAt,
  localDate: view.rec.localDate,
})

export const billPairs = (views: readonly ReviewView[]): BillPair[] => sameBillPairs(views.map(shown))

/** Each payment of a same-bill pair, by id, with which of the two it is and the other one. */
export function pairSides(
  views: readonly ReviewView[],
  pairs: readonly BillPair[],
): Map<string, PairSide> {
  const byId = new Map(views.map((v) => [v.rec.id, v]))
  const sides = new Map<string, PairSide>()
  for (const { announcement, charge } of pairs) {
    const [notice, charged] = [byId.get(announcement), byId.get(charge)]
    if (!notice || !charged) continue
    sides.set(announcement, { role: 'announcement', other: charged })
    sides.set(charge, { role: 'charge', other: notice })
  }
  return sides
}

/**
 * The payments with each announcement of a pair moved to sit right under its charge, so the two are drawn tied
 * together wherever the list would otherwise put the announcement.
 */
export function tiedOrder(
  views: readonly ReviewView[],
  pairs: readonly BillPair[],
): ReviewView[] {
  const noticeOf = new Map(pairs.map((p) => [p.charge, p.announcement]))
  const moved = new Set(noticeOf.values())
  const byId = new Map(views.map((v) => [v.rec.id, v]))
  return views
    .filter((v) => !moved.has(v.rec.id))
    .flatMap((v) => {
      const notice = byId.get(noticeOf.get(v.rec.id) ?? '')
      return notice ? [v, notice] : [v]
    })
}

/** Money in and out across the payments, a bill that waits twice counted once. */
export const totalsOf = (
  views: readonly ReviewView[],
  pairs: readonly BillPair[],
): WaitingTotals => waitingTotals(views.map(shown), pairs)

/** What the charge of a pair says once its announcement goes as its duplicate, while the list still has `was`. */
export interface Carried {
  was: string | null
  patch: Pick<RecommendationInfo, 'merchantRaw' | 'named'> & Partial<Pick<RecommendationInfo, 'suggestion'>>
}

/** Whether the list's text is a merchant, as the server says it (`named`, by `merchantKeyOf`). */
const textOf = (r: RecommendationInfo) => ({
  merchantRaw: r.merchantRaw,
  named: r.merchantRaw !== null && r.named !== false,
})

/**
 * What the charge reads as once "Dismiss duplicate" takes its announcement away: the merchant the server gives it
 * (`nameForCharge`), with the description and category the person's own decisions gave that merchant, which the
 * announcement already carries for the same amount. Shown at once, through the undo window, so the row does not wait
 * for the next read to say what it is. Null when the charge keeps its own text.
 */
export function carriedTo(
  charge: ReviewView,
  notice: ReviewView,
): Carried | null {
  const name = nameForCharge(textOf(charge.rec), textOf(notice.rec))
  if (name === null) return null
  const [own, theirs] = [charge.rec.suggestion, notice.rec.suggestion]
  const { description = null, categoryId = null, sightings = 0, settled = false } = theirs ?? {}
  const suggestion = own && theirs ? { suggestion: { ...own, description, categoryId, sightings, settled } } : {}
  return { was: charge.rec.merchantRaw, patch: { merchantRaw: name, named: true, ...suggestion } }
}

/** The payment as `carried` says it reads, while the server still has the text it was read with. */
export function withCarried(
  rec: RecommendationInfo,
  carried: ReadonlyMap<string, Carried>,
): RecommendationInfo {
  const c = carried.get(rec.id)
  return c && rec.merchantRaw === c.was ? { ...rec, ...c.patch } : rec
}
