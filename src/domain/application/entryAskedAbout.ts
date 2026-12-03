import type { PossibleMatch } from '../capture/duplicate'
import { pairsToAsk } from '../capture/sameMoney'
import type { CaptureRepository } from '../ports/captureRepository'
import type { SavedRow } from '../ports/captureSame'

/** How many of the open payments are looked at for a question about the same entry: the most a list page holds. */
const LISTED = 100

/**
 * The entry "Same payment?" would ask about for a payment about to be saved as this row, or null. It is the question of
 * the list, asked again because the person may have changed the row, and an entry may have been typed since. An entry the
 * list asks about with another payment is that one's.
 */
export async function entryAskedAbout(
  captures: CaptureRepository,
  owner: string,
  id: string,
  row: SavedRow,
): Promise<PossibleMatch | null> {
  const { items, answers } = await captures.moneyAsSaved(owner, id, row)
  const closest = (skip: ReadonlySet<number>) =>
    pairsToAsk(
      items.filter((m) => !m.entry || !skip.has(m.entry.row.transactionId)),
      answers,
    )[0]?.[1].entry?.row ?? null
  if (closest(new Set()) === null) return null
  const open = await captures.listOpenRecommendations(owner, LISTED)
  const others = open.flatMap((r) =>
    r.id !== id && r.samePayment && 'entry' in r.samePayment.other ? [r.samePayment.other.entry.transactionId] : [],
  )
  return closest(new Set(others))
}
