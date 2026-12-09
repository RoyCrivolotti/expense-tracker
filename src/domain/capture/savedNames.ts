import { ANY_AMOUNT } from './merchants'
import type { MerchantRow } from './suggestion'
import { foldTitle } from './text'

/** The most names a suggestion carries. A form offers fewer, and `total` says how many there are. */
export const MAX_SAVED_NAMES = 6

/** One name the person saved a shop's payments under before, with the category last saved with it. */
export interface SavedName {
  /** As the person last spelled it. */
  description: string
  categoryId: number | null
  /** True when it was saved for this exact bank text, false when only for another spelling of the shop. */
  exact: boolean
}

/** Every name a shop's payments were saved under, the most relevant first, and how many there are in all. */
export interface SavedNames {
  shown: SavedName[]
  total: number
}

interface Held extends SavedName {
  lastSeen: string
}

/** The rows' names, one per folded spelling, each as its most recently used row has it. */
function namesIn(
  rows: readonly MerchantRow[],
  exact: boolean,
  into: Map<string, Held>,
): void {
  for (const row of rows) {
    if (row.amountCents !== ANY_AMOUNT) continue
    const key = foldTitle(row.description)
    const held = into.get(key)
    const newer = held === undefined || row.lastSeen > held.lastSeen
    into.set(key, {
      description: newer ? row.description : held.description,
      categoryId: newer ? row.categoryId : held.categoryId,
      lastSeen: newer ? row.lastSeen : held.lastSeen,
      exact: exact || held?.exact === true,
    })
  }
}

/**
 * The names a payment's shop was saved under before, for the person to pick from: `first` (the suggested description)
 * leads, then the names saved for this exact bank text, then those saved only for another spelling of the shop, each
 * group most recently used first. Every save votes once at any price, so those rows hold every name. Null when
 * nothing was saved. Never a reason for one tap: it only lists what there is.
 */
export function savedNames(
  exact: readonly MerchantRow[],
  otherSpellings: readonly MerchantRow[],
  first: string | null,
): SavedNames | null {
  const held = new Map<string, Held>()
  namesIn(exact, true, held)
  namesIn(otherSpellings, false, held)
  if (held.size === 0) return null
  const lead = first === null ? null : foldTitle(first)
  const rank = (name: Held) => (foldTitle(name.description) === lead ? 0 : name.exact ? 1 : 2)
  const ordered = [...held.values()].sort(
    (a, b) => rank(a) - rank(b) || b.lastSeen.localeCompare(a.lastSeen) || a.description.localeCompare(b.description),
  )
  return {
    shown: ordered.slice(0, MAX_SAVED_NAMES).map(({ description, categoryId, exact: own }) => ({
      description,
      categoryId,
      exact: own,
    })),
    total: ordered.length,
  }
}
