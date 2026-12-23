import { sortedMonths } from '../engine/dates'

/**
 * How many months with data, counted back from the viewed month and including it, hold real rows. The
 * same-days cut and the per-row readers reach 12 months back, and 12 is one short for the year-ago
 * baseline (see docs/ENGINE-HISTORY.md, "Where a bound changes the output").
 */
export const HYDRATED_DATA_MONTHS = 13

/**
 * How a ledger is held: as a window of `dataMonths` months with data as rows, with the sums of the rest. Every ledger is
 * held this way whatever its size, so the path a large ledger depends on is the one used every day.
 */
export interface HydrationPolicy {
  dataMonths: number
}

export const DEFAULT_HYDRATION_POLICY: HydrationPolicy = {
  dataMonths: HYDRATED_DATA_MONTHS,
}

/**
 * The newest `count` months with data up to and including `viewed`. Windows count months with data, not
 * calendar months, so across a gap in the data the window reaches further back in time. `viewed` need
 * not have data itself (a deep link can open an empty month): the months before it are used.
 */
export function chooseHydratedMonths(
  dataMonths: Iterable<string>,
  viewed: string,
  count: number = HYDRATED_DATA_MONTHS,
): string[] {
  const upToViewed = sortedMonths(dataMonths).filter((month) => month <= viewed)
  return count > 0 ? upToViewed.slice(-count) : []
}
