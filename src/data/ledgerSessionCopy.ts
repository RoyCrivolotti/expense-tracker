/**
 * What a session keeps on the device, and what it takes back from it: the held ledger with the recurring series read
 * under the same revision, or with none. A copy of rows and series of two moments would be a ledger that never existed.
 */
import type { RecurringSeries } from '../domain/engine/recurringSeries'
import { type HeldLedger, heldAsWindow } from './ledgerHold'
import type { SessionState } from './ledgerSession'

/** When the session's series were read, and how many writes that touched series it had seen then. */
export type SeriesRead = { revision: string; writes: number } | null

export interface SessionCopy {
  held: HeldLedger
  viewed: string
  series: RecurringSeries[] | null
}

/**
 * What to keep of `state`: the held ledger, the month shown, and the series only if they were read under the revision
 * the rows were read under, with no write since that could change one. Null while nothing is held, and while what is
 * held is a copy itself.
 */
export function copyOf(
  { held, viewed, series, offline }: SessionState,
  read: SeriesRead,
  writes: number,
): SessionCopy | null {
  if (!held || offline) return null
  const current = series !== null && read !== null && read.writes === writes && read.revision === held.revision
  return { held, viewed, series: current ? series : null }
}

/**
 * When the series a copy brings back count as read: under the copy's revision, so that a refresh that finds the ledger
 * unchanged keeps them. Null when they do not count at all: a ledger held in full has none of its own, and rows at no
 * known revision cannot vouch for any.
 */
export function restoredSeriesRead(
  held: HeldLedger,
  series: RecurringSeries[] | null,
  writes: number,
): SeriesRead {
  const { revision } = held
  return series === null || revision === null || !heldAsWindow(held) ? null : { revision, writes }
}
