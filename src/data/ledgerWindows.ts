/**
 * Which months of a held ledger to keep as rows: the whole ledger while it is small, otherwise the window around the
 * month on screen and the newest window.
 */
import type { ReferencePart } from '../domain/data/ledgerParts'
import { sortedMonths } from '../domain/engine/dates'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, chooseHydratedMonths, holdsAsWindow } from '../domain/ledger'
import { type HeldLedger, heldAsWindow } from './ledgerHold'

/**
 * The months to hold as rows for a screen showing `viewed`: the window around it, and the newest window,
 * which what reads the recent past (recent activity, the cash reserve, the pace) does not move away from.
 */
function windows(
  months: readonly string[],
  viewed: string,
  count: number,
): string[] {
  const newest = months[months.length - 1] ?? viewed
  return sortedMonths([...chooseHydratedMonths(months, viewed, count), ...chooseHydratedMonths(months, newest, count)])
}

/** Every month for a ledger held in full, otherwise the windows. */
export function wantedMonths(
  held: HeldLedger,
  viewed: string,
  count: number = HYDRATED_DATA_MONTHS,
): string[] {
  return heldAsWindow(held) ? windows(held.months, viewed, count) : held.months
}

/** The months to read as rows for a reference: every month when the policy holds the ledger in full, otherwise the windows. */
export function monthsToHold(
  reference: ReferencePart,
  viewed: string,
  policy: HydrationPolicy,
): string[] {
  return holdsAsWindow(reference.rowCount, policy)
    ? windows(reference.months, viewed, policy.dataMonths)
    : reference.months
}

/**
 * What a held ledger is read with: the policy, and the windows around `viewed` (the newest month when there is none) as
 * the months to read as rows.
 */
export function readOptionsFor(
  viewed: string | undefined,
  policy: HydrationPolicy,
) {
  return {
    policy,
    ...(viewed ? { viewed } : {}),
    hydrate: (reference: ReferencePart) => monthsToHold(reference, viewed ?? reference.months.at(-1) ?? '', policy),
  }
}

export function missingMonths(
  held: HeldLedger,
  wanted: readonly string[],
): string[] {
  return wanted.filter((month) => !held.rows.has(month))
}
