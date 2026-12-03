import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import { CARDS_OF_RECOMMENDATIONS_SQL } from '../capture/captureCardsSql'
import { withCardBills } from './d1CaptureCardBills'
import { withMatches } from './d1CaptureMatches'
import { moneyOf, withSameQuestions } from './d1CaptureSame'
import { withSuggestions } from './d1CaptureSuggestions'
import { rows } from './d1CaptureSupport'

/** Adds the card each recommendation of a page came from, in one read. */
async function withCards(
  db: D1Database,
  owner: string,
  page: Recommendation[],
): Promise<Recommendation[]> {
  if (page.length === 0) return page
  const found = await rows<{ rec_id: string; source: string; last4: string }>(
    db,
    CARDS_OF_RECOMMENDATIONS_SQL,
    owner,
    JSON.stringify(page.map((r) => r.id)),
  )
  const byRec = new Map(found.map((r) => [r.rec_id, { source: r.source, digits: r.last4 }]))
  return page.map((r) => ({ ...r, card: byRec.get(r.id) ?? null }))
}

/** Everything a list read adds to a page of open payments. Nothing of it is stored. */
export async function asListed(
  db: D1Database,
  owner: string,
  page: Recommendation[],
): Promise<Recommendation[]> {
  // The suggestion first, so the rest looks at the amount and type the person will see.
  const suggested = await withSuggestions(db, owner, await withCards(db, owner, page))
  const [matched, billed, money] = await Promise.all([
    withMatches(db, owner, suggested),
    withCardBills(db, owner, suggested),
    moneyOf(db, owner, suggested),
  ])
  // Last, since a payment that is a card's bill is not asked about here.
  return withSameQuestions(
    matched.map((r, i) => ({ ...r, cardBill: billed[i]?.cardBill ?? null })),
    money,
  )
}
