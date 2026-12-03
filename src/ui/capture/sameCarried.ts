import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { carriedName } from '#src/domain/capture/carriedName.ts'

/** What a payment says once another notice of it has joined it, while the list still has `was`. */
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
 * What a payment reads as once a yes takes the other notice of it away: the merchant the server gives it
 * (`carriedName`), with the description and category the person's own decisions gave that merchant, which the other
 * already carries for the same amount. Shown at once, so the row does not wait for the next read to say what it is. Null
 * when it keeps its own text.
 */
export function carriedTo(
  stays: RecommendationInfo,
  goes: RecommendationInfo,
): Carried | null {
  const name = carriedName(textOf(stays), textOf(goes))
  if (name === null) return null
  const [own, theirs] = [stays.suggestion, goes.suggestion]
  const { description = null, categoryId = null, sightings = 0, settled = false } = theirs ?? {}
  const suggestion = own && theirs ? { suggestion: { ...own, description, categoryId, sightings, settled } } : {}
  return { was: stays.merchantRaw, patch: { merchantRaw: name, named: true, ...suggestion } }
}

/** The payment as `carried` says it reads, while the server still has the text it was read with. */
export function withCarried(
  rec: RecommendationInfo,
  carried: Carried | undefined,
): RecommendationInfo {
  return carried && rec.merchantRaw === carried.was ? { ...rec, ...carried.patch } : rec
}
