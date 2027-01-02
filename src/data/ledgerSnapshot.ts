/**
 * What the browser keeps of a ledger so that it can be shown without the network. One record per signed-in
 * owner, under a key that names them, and only the current owner's: saving removes every other record, so a
 * second person on the same browser never opens the first one's figures, and a snapshot of someone else's is
 * discarded when it is found. A snapshot written by a build that read the dataset differently (`SNAPSHOT_VERSION`
 * moves whenever the dataset gains a required field) or in another ledger format is discarded too: reading it
 * could throw while the model is built, which costs the whole session where discarding costs one request.
 *
 * Saving is best effort and never throws: a full disk or a browser that refuses storage must not turn a load
 * that worked into one that failed.
 */
import type { AttachmentCounts, ReferenceTables } from '../domain/data/ledgerParts'
import type { RecurringSeries } from '../domain/engine/recurringSeries'
import type { MonthCell } from '../domain/ledger'
import type { Transaction, TransactionAttachment } from '../domain/types'
import { mayHoldCopyOf } from './accountHere'
import { isJustLeaving, leftNote, mayHaveLeft } from './leftBeside'
import type { HeldLedger } from './ledgerHold'
import { LEDGER_KEY_PREFIX, SNAPSHOT_VERSION, asked, withStore } from './offlineCache'
import { UNUSED_DAYS, countsDays } from './unusedDays'

/** Moves whenever the shape of `StoredLedger` does. */
export const LEDGER_SNAPSHOT_FORMAT = 3

/** A `HeldLedger` as plain data: the maps are lists, which IndexedDB stores and structured clone copies. */
interface StoredLedger {
  revision: string | null
  reference: ReferenceTables
  pinned: Transaction[]
  months: string[]
  rowsPerMonth: Record<string, number>
  rowCount: number
  attachmentCounts: AttachmentCounts
  cells: MonthCell[]
  rows: Array<[string, Transaction[]]>
  receipts: Array<[number, TransactionAttachment[]]>
  /**
   * The recurring series, read under `revision`, or null: there are none until a screen that uses them has read them
   * at the revision the rows were read under.
   */
  series: RecurringSeries[] | null
}

interface LedgerSnapshotRecord {
  key: string
  version: number
  format: number
  owner: string
  savedAt: string
  viewed: string
  ledger: StoredLedger
  /** On a computer, the days after which the copy is no longer shown (`unusedDays.ts`). Left out everywhere else. */
  unusedDays?: number
}

export interface LedgerSnapshot {
  held: HeldLedger
  /** The series read under the held ledger's revision, or null when there were none to keep. */
  series: RecurringSeries[] | null
  viewed: string
  savedAt: string
}

const keyFor = (owner: string): string => `${LEDGER_KEY_PREFIX}${owner}`

const isList = (value: unknown): value is unknown[] => Array.isArray(value)
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isListOrNull = (value: unknown): boolean => value === null || isList(value)

/** A copy whose `cells` is not a list (an older build saved null for a ledger it held in full) is not one to open. */
function hasLedgerShape(ledger: unknown): ledger is StoredLedger {
  return (
    isObject(ledger) &&
    isObject(ledger.reference) &&
    isList(ledger.pinned) &&
    isList(ledger.months) &&
    isObject(ledger.rowsPerMonth) &&
    typeof ledger.rowCount === 'number' &&
    isObject(ledger.attachmentCounts) &&
    isList(ledger.cells) &&
    isList(ledger.rows) &&
    isList(ledger.receipts) &&
    isListOrNull(ledger.series)
  )
}

/** Pure, so that it can be tested without an IndexedDB: whether `record` is a snapshot this build can open for `owner`. */
export function isUsableLedgerSnapshot(
  record: unknown,
  owner: string,
): record is LedgerSnapshotRecord {
  if (!isObject(record) || record.version !== SNAPSHOT_VERSION || record.format !== LEDGER_SNAPSHOT_FORMAT) return false
  if (record.owner !== owner || record.key !== keyFor(owner)) return false
  return typeof record.viewed === 'string' && typeof record.savedAt === 'string' && hasLedgerShape(record.ledger)
}

function storedOf(
  held: HeldLedger,
  series: RecurringSeries[] | null,
): StoredLedger {
  return {
    revision: held.revision,
    reference: held.reference,
    pinned: held.pinned,
    months: held.months,
    rowsPerMonth: held.rowsPerMonth,
    rowCount: held.rowCount,
    attachmentCounts: held.attachmentCounts,
    cells: held.cells,
    rows: [...held.rows].map(([month, list]) => [month, [...list]]),
    receipts: [...held.receipts].map(([id, list]) => [id, [...list]]),
    series,
  }
}

function heldOf({ series: _series, ...stored }: StoredLedger): HeldLedger {
  return {
    ...stored,
    rows: new Map(stored.rows),
    receipts: new Map(stored.receipts),
  }
}

/**
 * Keeps `held`, with the series read under its revision if there are any, as `owner`'s snapshot and removes every other
 * record: another owner's snapshot, and the copy of the whole dataset that builds before this one kept under `latest`,
 * which nothing opens any more. Resolves false when it could not, and when another tab has since signed someone else in
 * or ended the session (`accountHere.ts`): a read that was on its way then is not `owner`'s to keep.
 */
export async function saveLedgerSnapshot(
  owner: string,
  held: HeldLedger,
  viewed: string,
  series: RecurringSeries[] | null = null,
): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false
  const record: LedgerSnapshotRecord = {
    key: keyFor(owner),
    version: SNAPSHOT_VERSION,
    format: LEDGER_SNAPSHOT_FORMAT,
    owner,
    savedAt: new Date().toISOString(),
    viewed,
    ledger: storedOf(held, series),
    ...(countsDays(owner) ? { unusedDays: UNUSED_DAYS } : {}),
  }
  try {
    await withStore('readwrite', async (store) => {
      // Asked once the store is open and not before, since opening it can take long enough for that to change.
      if (!mayHoldCopyOf(owner)) throw new Error('No longer signed in')
      // Once the server has had its time and still sends rows, they stayed: the note goes with the other records.
      if (isJustLeaving(owner, await leftNote(store))) throw new Error('May be signing out')
      const keys = await asked(store.getAllKeys())
      for (const key of keys) {
        if (key !== record.key) await asked(store.delete(key))
      }
      await asked(store.put(record))
    })
    return true
  } catch {
    return false
  }
}

/**
 * `owner`'s snapshot, or null when there is none or it is not one this build can open (which is removed). The app is
 * opening for `owner`, so a record that names anyone else is removed as well, here and not only at the next save: the
 * person it names is not the one signed in, and a start with no network would open on it for whoever holds the device.
 */
export async function loadLedgerSnapshot(owner: string): Promise<LedgerSnapshot | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    return await withStore('readwrite', async (store) => {
      // Nor is anyone else's removed for an account that is no longer the one signed in: it would be theirs.
      if (!mayHoldCopyOf(owner) || mayHaveLeft(owner, await leftNote(store))) return null
      for (const key of await asked(store.getAllKeys())) {
        if (key !== keyFor(owner)) await asked(store.delete(key))
      }
      const record: unknown = await asked(store.get(keyFor(owner)))
      if (record === undefined) return null
      if (!isUsableLedgerSnapshot(record, owner)) {
        await asked(store.delete(keyFor(owner)))
        return null
      }
      return {
        held: heldOf(record.ledger),
        series: record.ledger.series,
        viewed: record.viewed,
        savedAt: record.savedAt,
      }
    })
  } catch {
    return null
  }
}

/** Removes `owner`'s snapshot, for a server that has said they may not read it. Never throws: it is a clean-up. */
export async function forgetLedgerSnapshot(owner: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    await withStore('readwrite', (store) => asked(store.delete(keyFor(owner))))
  } catch {
    /* a store that cannot be written cannot be cleared either */
  }
}
