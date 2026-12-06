/**
 * The three things a ledger is read in, each with its own race guard. A write the user makes while a read
 * is on its way is newer than what the read will bring, and putting the read's answer in would show the
 * old value again. What was written decides what is dropped: a changed row does not make a new reference
 * unusable, nor the other way round, so one counter per resource replaces a single count of every write.
 */
import type { HeldLedger } from './ledgerHold'

export type Resource = 'reference' | 'rows' | 'cube'

export type Epochs = Readonly<Record<Resource, number>>

export const NO_EPOCHS: Epochs = { reference: 0, rows: 0, cube: 0 }

export function bump(
  epochs: Epochs,
  resources: readonly Resource[],
): Epochs {
  const next = { ...epochs }
  for (const resource of resources) next[resource] += 1
  return next
}

/** Which resources a read that started at `started` may still replace, now that the epochs are `now`. */
export function stillCurrent(
  started: Epochs,
  now: Epochs,
): Record<Resource, boolean> {
  return {
    reference: started.reference === now.reference,
    rows: started.rows === now.rows,
    cube: started.cube === now.cube,
  }
}

/**
 * A month held as rows with no sums, which the first read of a session leaves, is in no read of rows that does not
 * hold it, and the sums that are kept do not have it either, so it keeps its rows: dropping them would take it out of
 * the totals.
 */
function withRowsOfUnsummedMonths(
  held: HeldLedger,
  rows: HeldLedger['rows'],
): HeldLedger['rows'] {
  const summed = new Set((held.cells ?? []).map((cell) => cell.budgetMonth))
  const kept = new Map(rows)
  for (const [month, list] of held.rows) if (!kept.has(month) && !summed.has(month)) kept.set(month, list)
  return kept
}

/**
 * Puts what a full read brought into what is held, resource by resource. A resource written to since the
 * read started keeps its value. The revision is the read's only when every resource took it: otherwise
 * what is held is part this read and part later local writes, and no revision describes that.
 *
 * `fromCopy` says that what is held is a saved copy and not something this session read. Its receipt lists were read
 * under its revision, by a session that would have heard of a change, and nobody has told this one of any. So once the
 * revision has moved none is kept: a receipt swapped for another elsewhere leaves the count as it was.
 */
export function mergeRead(
  held: HeldLedger,
  read: HeldLedger,
  current: Record<Resource, boolean>,
  fromCopy = false,
): HeldLedger {
  let next = held
  if (current.reference) {
    next = {
      ...next,
      reference: read.reference,
      months: read.months,
      rowsPerMonth: read.rowsPerMonth,
      rowCount: read.rowCount,
      attachmentCounts: read.attachmentCounts,
    }
  }
  if (current.rows) next = { ...next, pinned: read.pinned, rows: read.rows }
  if (current.cube) next = { ...next, cells: read.cells }
  else if (current.rows) next = { ...next, rows: withRowsOfUnsummedMonths(held, next.rows) }
  // A list read before is kept while the counts say the transaction still has that many receipts; one that no
  // longer fits was changed elsewhere, or belongs to a row that is no longer held, and is read again on request.
  // The lists of rows the counts do not cover go with them, so every receipt is no longer held.
  const outdated = fromCopy && (held.revision === null || held.revision !== read.revision)
  const receipts = outdated
    ? []
    : [...next.receipts].filter(([id, list]) => (next.attachmentCounts[id] ?? 0) === list.length)
  next = { ...next, receipts: new Map(receipts) }
  delete next.everyReceipt
  return { ...next, revision: current.reference && current.rows && current.cube ? read.revision : null }
}
