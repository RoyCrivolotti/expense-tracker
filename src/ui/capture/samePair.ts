import type { PossibleMatch, RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { SameQuestion } from '#src/domain/capture/sameMoney.ts'
import type { ReviewView } from './reviewFields'

/** A waiting payment's place in a pair of two: whether it is the one a yes keeps, and the other one. */
export interface PairSide {
  kept: boolean
  other: ReviewView
}

export type Pairs = ReadonlyMap<string, PairSide>

/** A question on screen: the waiting payment a yes removes, and what it keeps, which is another one or an entry. */
export type Asked = { goes: ReviewView } & (
  { kept: ReviewView; entry?: undefined } | { kept?: undefined; entry: PossibleMatch }
)

const otherKey = ({ other }: SameQuestion) =>
  'payment' in other ? other.payment : `entry:${other.entry.transactionId}`

/** One name for a pair, whichever of its two items asks. */
export const pairKey = (
  a: string,
  b: string,
) => [a, b].sort().join(' ')

/** The pair a question is about, by `pairKey`. */
export const askedKey = ({ goes, kept, entry }: Asked) =>
  pairKey(goes.rec.id, entry ? `entry:${entry.transactionId}` : kept.rec.id)

/**
 * The payments with only the questions that still stand: not one answered "No, different" here, nor one about a payment
 * that has left the list since it was read.
 */
export function stillAsked(
  items: readonly RecommendationInfo[],
  different: { has: (pair: string) => boolean },
): RecommendationInfo[] {
  const asks = new Map(items.map((r) => [r.id, r.samePayment ? otherKey(r.samePayment) : null]))
  return items.map((r) => {
    const question = r.samePayment
    if (!question) return r
    const other = otherKey(question)
    const stands = !different.has(pairKey(r.id, other)) && ('entry' in question.other || asks.get(other) === r.id)
    return stands ? r : { ...r, samePayment: null }
  })
}

/** Each waiting payment paired with another one, by id. */
export function pairsOf(views: readonly ReviewView[]): Pairs {
  const byId = new Map(views.map((v) => [v.rec.id, v]))
  return new Map(
    views.flatMap((view) => {
      const question = view.rec.samePayment
      const other = question && 'payment' in question.other ? byId.get(question.other.payment) : undefined
      return other ? [[view.rec.id, { kept: question!.stays === 'this', other }] as const] : []
    }),
  )
}

/** Whether a payment or the one it is paired with may be a card's bill, which is asked about first. */
export const mayBeBill = (
  view: ReviewView,
  pair: PairSide | undefined,
) => [view, ...(pair ? [pair.other] : [])].some((v) => v.cardBill.kind !== 'none')

/**
 * "Same payment?" about this payment, or null when there is nothing to ask. A card's bill is asked about first, unless
 * the server has just refused to add the payment for the entry: then only an answer lets it be added.
 */
export function askedAbout(
  view: ReviewView,
  pairs: Pairs,
): Asked | null {
  const pair = pairs.get(view.rec.id)
  if (pair) {
    if (mayBeBill(view, pair)) return null
    return pair.kept ? { goes: pair.other, kept: view } : { goes: view, kept: pair.other }
  }
  const question = view.rec.samePayment
  if (!question || 'payment' in question.other) return null
  return question.refused || !mayBeBill(view, undefined) ? { goes: view, entry: question.other.entry } : null
}

/**
 * Which payment each one sits right under, by id: the one a yes removes under the one it keeps. Two the person said are
 * different stay as they were, so no row moves under the finger that answered.
 */
export function seatsOf(
  views: readonly ReviewView[],
  pairs: Pairs,
  different: Iterable<readonly [kept: string, under: string]>,
): ReadonlyMap<string, string> {
  const waiting = new Set(views.map((v) => v.rec.id))
  const under = new Map([...pairs].flatMap(([id, pair]) => (pair.kept ? [] : [[id, pair.other.rec.id] as const])))
  for (const [kept, id] of different) {
    const free = !under.has(id) && !under.has(kept) && ![...under.values()].includes(id)
    if (free && waiting.has(id) && waiting.has(kept)) under.set(id, kept)
  }
  return under
}

/** The payments with each one under the payment it sits under. */
export function seated(
  views: readonly ReviewView[],
  under: ReadonlyMap<string, string>,
): ReviewView[] {
  return views.flatMap((v) =>
    under.has(v.rec.id) ? [] : [v, ...views.filter((u) => under.get(u.rec.id) === v.rec.id)],
  )
}
