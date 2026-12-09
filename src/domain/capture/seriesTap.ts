/**
 * What a monthly series a payment fits does to the review: which series fills the fields, and whether one tap may
 * still add the payment. One rule for the review card and for what a notification says (`notice.ts`).
 */
import type { CardBillOutcome } from './cardBill'
import type { SeriesFit, SeriesHint } from './seriesMatch'
import { foldTitle } from './text'

export const NO_HINT: SeriesHint = { kind: 'none' }

/**
 * The series the fields are filled from: the one a hint names, unless the person's own name for the merchant already
 * is the series' name, when the fields stay as their history has them and one tap follows the usual rule. Two series
 * fill nothing: the person picks one.
 */
export function seriesToFill(
  hint: SeriesHint,
  label: string | null,
): SeriesFit | null {
  if (hint.kind === 'none' || hint.kind === 'choose') return null
  if (label !== null && foldTitle(label) === foldTitle(hint.series.description)) return null
  return hint.series
}

/**
 * The name the series match hears as the person's own for the payment's bank text (`PushToMatch.votedDescription`). A
 * name lent by another spelling of the shop is not one: it was never saved for this text, so it must not argue with a
 * monthly charge that is due, nor be asked about as the charge's old name. One rule for the card and the notification.
 */
export const votedName = (history: { name: string | null; otherSpelling?: boolean | undefined }): string | null =>
  history.otherSpelling === true ? null : history.name

/**
 * What the monthly charge the person's own name for the merchant is usually costs, when this payment costs something
 * else and fits no series: the name is then in doubt, and the payment is looked at before it is added. Null otherwise.
 */
export const usualPriceOf = (hint: SeriesHint): number | null =>
  hint.kind === 'none' ? (hint.usualCents ?? null) : null

/**
 * Two series are always the person's to choose between: votes never pick one by a tap. Nor is a payment added by a tap
 * from another account than its series is paid from (the person is asked whether it moved), nor one that may be a
 * card's bill (added, it would count the card's purchases twice).
 */
export function mayTap(
  hint: SeriesHint,
  cardBill: CardBillOutcome,
): boolean {
  return hint.kind !== 'choose' && hint.kind !== 'moved' && cardBill.kind === 'none'
}
