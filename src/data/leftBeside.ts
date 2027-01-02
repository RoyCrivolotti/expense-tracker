/**
 * The note that somebody asked to leave (`leaving.ts`) as it is kept a second time, beside the saved copy, for a browser
 * that was killed and has lost the first. `noteLeaving.ts` writes it. Whoever opens the store for a copy reads it there.
 */
import { isAccountHere, lastSignedIn, noteAccountHere } from './accountHere'
import { LEAVING_KEY, type Note, isLeaving, isRecent, leavingNote, parseLeaving } from './leaving'
import { asked, withStore } from './offlineCache'

/** What the note that somebody asked to leave is keyed by. */
export const LEFT_KEY = 'left'

export interface LeftRecord {
  key: typeof LEFT_KEY
  note: string
}

/** The note that somebody asked to leave, or nothing. */
export const leftNote = async (store: IDBObjectStore): Promise<string> =>
  ((await asked(store.get(LEFT_KEY))) as LeftRecord | undefined)?.note ?? ''

/** The note, unless someone has signed in since: that clears only the first. */
function parseKept(kept: string): Note | null {
  const note = parseLeaving(kept)
  return note && Number(lastSignedIn()) > note.at ? null : note
}

/** Whether `account` may have left by either note, `kept` being the one beside the copy. */
export const mayHaveLeft = (
  account: string,
  kept: string,
): boolean => isLeaving(account) || parseKept(kept)?.account === account

/** Whether the note beside the copy is too recent for rows the server has just sent to say that `account` stays. */
export function isJustLeaving(
  account: string,
  kept: string,
  now = Date.now(),
): boolean {
  const note = parseKept(kept)
  return note?.account === account && isRecent(note, now)
}

/**
 * A browser that was killed has lost its own note, and perhaps whose session it had: back from beside the copy, the next
 * answer that nobody is signed in drops what is left.
 */
export function recallLeaving(kept: string): void {
  const note = parseKept(kept)
  if (!note || leavingNote() !== null || !isAccountHere(note.account)) return
  try {
    localStorage.setItem(LEAVING_KEY, kept)
    noteAccountHere(note.account)
  } catch {
    /* the copy is not opened either way */
  }
}

/** The server has settled the first note: this one goes too, unless it is of somebody who has asked to leave since. */
export async function forgetLeft(now = Date.now()): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    await withStore('readwrite', async (store) => {
      const note = parseLeaving(await leftNote(store))
      if (!note || !isRecent(note, now)) await asked(store.delete(LEFT_KEY))
    })
  } catch {
    /* it goes with the next read of the ledger that is saved */
  }
}
