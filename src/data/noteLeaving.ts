/**
 * Writing down that this browser is about to ask to leave (`leaving.ts` says why, and reads it). It is written twice. In
 * `localStorage` it is there at once, in every tab. Chromium writes that to the disk up to a minute late, though, and a
 * browser that is killed before then forgets it, so the note is kept in the store of the saved copy as well.
 */
import { accountHere } from './accountHere'
import { within } from './answerLimits'
import { LEAVING_KEY, type Leaving } from './leaving'
import { LEFT_KEY, type LeftRecord, leftNote } from './leftBeside'
import { asked, withStore } from './offlineCache'

/** A store that has not answered by now is not waited for: a person must be able to sign out with one that is stuck. */
export const DROP_WAIT_MS = 2000

/** Changes the note of the store, and resolves once it is on the disk: with the one it held, or null. Never rejects. */
async function changeKept(change: (was: string | null) => string | null): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null
  const write = async (store: IDBObjectStore) => {
    const was = (await leftNote(store)) || null
    const now = change(was)
    if (now === null) await asked(store.delete(LEFT_KEY))
    else if (now !== was) await asked(store.put({ key: LEFT_KEY, note: now } satisfies LeftRecord))
    return was
  }
  return withStore('readwrite', write, 'on disk').catch(() => null)
}

/** In a transaction of its own: a store too full for the note would take the removal back with it. */
async function dropCopies(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const clear = async (store: IDBObjectStore) => {
    for (const key of await asked(store.getAllKeys())) if (key !== LEFT_KEY) await asked(store.delete(key))
  }
  await withStore('readwrite', clear, 'on disk').catch(() => undefined)
}

/** The note as it was before, or null when this one could not be written. */
function writeHere(
  account: string,
  note: string,
): { was: string | null } | null {
  try {
    if (accountHere() !== account) return null
    const was = localStorage.getItem(LEAVING_KEY)
    localStorage.setItem(LEAVING_KEY, note)
    return { was }
  } catch {
    return null
  }
}

/** Puts back what was there, unless another tab has written since. */
function putBack(
  note: string,
  was: string | null,
): void {
  try {
    if (localStorage.getItem(LEAVING_KEY) !== note) return
    if (was === null) localStorage.removeItem(LEAVING_KEY)
    else localStorage.setItem(LEAVING_KEY, was)
  } catch {
    /* it was never written */
  }
}

/**
 * Called before the request is sent, which waits for it. That is no wait at all while the note can be written. When the
 * browser refuses it (its storage is full, or blocked) the saved copy itself goes first, so that none is left to open.
 *
 * Resolves with what to call when the server answers that nothing was ended. It puts back what was there before, which
 * may be the note of another tab that asked to leave and was closed: this answer says nothing of that one.
 */
export async function noteLeaving(
  account: string,
  how: Leaving,
  now = Date.now(),
): Promise<() => void> {
  // At the old address, and for somebody who is not the one here, there is nothing to write down.
  const here = accountHere()
  if (here !== null && here !== account) return () => undefined
  const note = `${now} ${how} ${account}`
  const written = writeHere(account, note)
  if (!written) await within(dropCopies(), DROP_WAIT_MS, undefined)
  const kept = changeKept(() => note)
  return () => {
    putBack(note, written?.was ?? null)
    void kept.then((was) => changeKept((is) => (is === note ? was : is)))
  }
}
