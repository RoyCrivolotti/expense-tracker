/**
 * Whose copy this device keeps for when the network does not answer, and getting rid of it. It is loaded only when
 * the access check has failed, so the sign-in path of a browser that is online carries none of it.
 */
import { mayHoldCopyOf } from './accountHere'
import { LEDGER_KEY_PREFIX, SNAPSHOT_VERSION, withStore } from './offlineCache'
import { isCopyUnused } from './unusedDays'

const ask = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })

/** A store that has not answered by now is not going to, and the person is waiting on a screen that has nothing else to say. */
const LOOK_UP_MS = 3000

interface Named {
  version?: number
  owner?: string
  savedAt?: string
  unusedDays?: number
}

export interface SavedCopy {
  owner: string
  /** On a computer, not used for 7 days: there is a copy, and it is not to be shown. */
  unused: boolean
}

/**
 * The person the saved copy is for, or null when there is none this build can open. Only a ledger's copy counts: the
 * copy an older build kept of the whole dataset (`latest`) is one the app can no longer open. Copies that name more
 * than one person name no one: nothing here can say which of them is holding the phone. Nor does one for an account that
 * is not the one this browser last signed in to, left by a clean-up that failed. A store that does not answer within a
 * few seconds counts as holding nothing.
 */
export async function savedCopyHere(): Promise<SavedCopy | null> {
  if (typeof indexedDB === 'undefined') return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const giveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LOOK_UP_MS)
  })
  try {
    return await Promise.race([lookUp(), giveUp])
  } finally {
    clearTimeout(timer)
  }
}

async function lookUp(): Promise<SavedCopy | null> {
  try {
    const copies = await withStore('readonly', async (store) => {
      const found = new Map<string, SavedCopy>()
      for (const key of await ask(store.getAllKeys())) {
        if (typeof key !== 'string' || !key.startsWith(LEDGER_KEY_PREFIX)) continue
        const record = (await ask(store.get(key))) as Named | undefined
        if (record?.version !== SNAPSHOT_VERSION || !record.owner) continue
        found.set(record.owner, { owner: record.owner, unused: isCopyUnused({ ...record, owner: record.owner }) })
      }
      return [...found.values()]
    })
    const [copy, another] = copies
    return copy && !another && mayHoldCopyOf(copy.owner) ? copy : null
  } catch {
    return null
  }
}

/**
 * Removes the copy of a computer that went unused for 7 days, once the server has said that the session is over. Looked
 * at again with the store open, since someone can have signed in from another tab meanwhile: a copy whose days are
 * running again stays, and so does any that is not of the account this browser names. Never throws.
 */
export async function forgetUnusedCopy(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    await withStore('readwrite', async (store) => {
      for (const key of await ask(store.getAllKeys())) {
        const record = (await ask(store.get(key))) as Named | undefined
        const owner = record?.owner
        if (owner && mayHoldCopyOf(owner) && isCopyUnused({ ...record, owner })) await ask(store.delete(key))
      }
    })
  } catch {
    /* it is still not shown, and the next answer tries again */
  }
}

/** Removes every copy, for a server that has said the person may not read it. The store holds nothing else. Never throws. */
export async function forgetSavedCopies(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    await withStore('readwrite', async (store) => {
      for (const key of await ask(store.getAllKeys())) await ask(store.delete(key))
    })
  } catch {
    /* a store that cannot be written cannot be cleared either; a copy is still refused to anyone it is not for */
  }
}
