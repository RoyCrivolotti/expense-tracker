import { merchantVotes, type MerchantVote, type SavedForMerchant } from './merchants'

/**
 * A ledger row that a saved payment from the review list made or was linked to, and whose decision voted for its
 * merchant: the bank's text the vote was keyed by, when that decision was made, and the row as it is before a
 * correction. The row is what the vote was cast from, as long as every edit since was un-taught.
 */
export interface SavedPayment {
  txnId: number
  merchantRaw: string
  decidedAt: string
  row: SavedForMerchant
}

/**
 * One change to a merchant row (`capture_merchants`): `by` votes added or taken back. A change of 0 votes is a row that
 * keeps its vote and takes the corrected category, type and account. `at` is when the payment was decided, so a moved
 * vote counts as cast then: it sets the row's category only when no later payment voted for that row, and never makes
 * an old row look recently seen.
 */
export interface MerchantChange extends MerchantVote {
  by: -1 | 0 | 1
  at: string
}

const sameRow = (
  a: MerchantVote,
  b: MerchantVote,
) => a.key === b.key && a.amountCents === b.amountCents && a.description === b.description

const sameDetails = (
  a: MerchantVote,
  b: MerchantVote,
) => a.categoryId === b.categoryId && a.type === b.type && a.accountId === b.accountId

/**
 * What a correction un-teaches: the votes the row cast as it was are taken back and the row as it is now votes
 * instead, so memory ends as if the payment had been saved that way. A rename moves the vote to the new name, an
 * amount moves the price's vote, a delete (`after` null) takes the votes back, and a row that keeps its vote only
 * changes the details it was saved with. An edit that touches nothing a vote holds changes nothing. Votes are found
 * under the bank's text as the decision saw it, so a payment whose text was cleared since is not here at all.
 */
export function correctionChanges(
  payment: SavedPayment,
  after: SavedForMerchant | null,
): MerchantChange[] {
  const cast = merchantVotes(payment.merchantRaw, payment.row)
  const now = after === null ? [] : merchantVotes(payment.merchantRaw, after)
  const at = payment.decidedAt
  const back = cast.filter((v) => !now.some((n) => sameRow(n, v))).map((v) => ({ ...v, by: -1 as const, at }))
  const kept = now
    .filter((n) => cast.some((v) => sameRow(v, n) && !sameDetails(v, n)))
    .map((n) => ({ ...n, by: 0 as const, at }))
  const added = now.filter((n) => !cast.some((v) => sameRow(v, n))).map((n) => ({ ...n, by: 1 as const, at }))
  return [...back, ...kept, ...added]
}

/** Whether two rows agree on everything a vote is cast from. */
export function sameSaved(
  a: SavedForMerchant,
  b: SavedForMerchant,
): boolean {
  return (
    a.description === b.description &&
    a.amountCents === b.amountCents &&
    a.type === b.type &&
    a.accountId === b.accountId &&
    a.categoryId === b.categoryId
  )
}
