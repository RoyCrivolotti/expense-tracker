/**
 * How far an import has got, kept on the device so that it outlives the page: a reload, a closed browser or another
 * person signing in ends an import between two requests, and what was saved by then is in the ledger.
 *
 * Each person has notes of their own, under a key that names them: one for each file whose import stopped, the last
 * import's last. They hold counts and marks (`importFile.ts`), and nothing of what the rows say. So unlike the
 * per-person settings they are not dropped when a session is ended on purpose (`forgetEveryonesSettings`): that is one
 * of the ways an import stops.
 */
const KEY = 'expense:import-part-done'

export const importNoteKey = (owner: string | undefined): string => (owner ? `${KEY}:${owner}` : KEY)

/** Rows are counted from the first of the file that could be read, and a line is where such a row is in the file. */
export interface ImportNote {
  total: number
  /** The first `saved` rows are in the ledger, and end at `savedLine`. */
  saved: number
  savedLine: number
  /** A request for the rows up to `maybe` got no answer, so those after `saved` may be there too. Else it is `saved`. */
  maybe: number
  maybeLine: number
  /** Lines before `maybeLine` that could not be read, so their rows were never sent. */
  skipped: number
  /** Rows of each file the import was tried from: it may go on from one that has only the rest, and back. */
  sizes: number[]
  /** Marks to know the file by: of the first row of each of those files, */
  firsts: number[]
  /** of the last row saved and the first that is not, of the last that may be, and of the last of the file. */
  before: number
  next: number
  upTo: number
  last: number
  /** Another file has been imported since, which may have had some of the rows that were left. */
  earlier: boolean
}

const COUNTS = [
  'total',
  'saved',
  'savedLine',
  'maybe',
  'maybeLine',
  'skipped',
  'before',
  'next',
  'upTo',
  'last',
] as const

function isNote(kept: unknown): kept is ImportNote {
  const note = kept as ImportNote | null
  return (
    COUNTS.every((field) => Number.isInteger(note?.[field]) && note![field] >= 0) &&
    typeof note!.earlier === 'boolean' &&
    Array.isArray(note!.sizes) &&
    Array.isArray(note!.firsts) &&
    note!.saved <= note!.maybe &&
    note!.maybe <= note!.total &&
    note!.maybe > 0
  )
}

export function parseImportNotes(raw: string | null): ImportNote[] {
  if (raw === null) return []
  try {
    const kept: unknown = JSON.parse(raw)
    return Array.isArray(kept) ? kept.filter(isNote) : []
  } catch {
    return []
  }
}

/** The notes as they are kept, the same string for as long as they have not changed. */
export function readImportNotes(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const listeners = new Set<() => void>()

/** Keeps `notes`, or nothing when there are none. A browser that refuses imports all the same, and cannot tell later. */
export function writeImportNotes(
  key: string,
  notes: readonly ImportNote[],
): void {
  try {
    if (notes.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(notes))
  } catch {
    /* as above */
  }
  listeners.forEach((listener) => listener())
}

/** Told when the notes change, in this tab or another. */
export function onImportNotes(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

/** Not in a browser from before 2022, where an import in another tab cannot be told from one that stopped. */
const locks = (): LockManager | undefined => (navigator as { locks?: LockManager }).locks

/**
 * Runs an import, and nothing when one is under way for the same person, in this tab or another. The browser lets go of
 * the lock when the page is gone, however it went, which is how the last note is known to be of an import that stopped.
 */
export async function whileImporting(
  key: string,
  work: () => Promise<void>,
): Promise<void> {
  const held = locks()
  if (!held) return work()
  await held.request(key, { ifAvailable: true }, (lock) => (lock ? work() : undefined))
}

export async function isImporting(key: string): Promise<boolean> {
  const now = await locks()?.query()
  return now?.held?.some((lock) => lock.name === key && lock.mode === 'exclusive') ?? false
}

/** Resolves once the import under way has ended, and never after `signal`. */
export async function importEnded(
  key: string,
  signal: AbortSignal,
): Promise<void> {
  await locks()?.request(key, { mode: 'shared', signal }, () => undefined)
}
