/**
 * The store in the browser that holds the copy of a ledger kept for when the network does not answer
 * (`ledgerSnapshot.ts` writes and reads it, `savedCopy.ts` says whose it is). The names of the database and of the
 * store are what every copy already saved is found under, so they do not change.
 */
const DB_NAME = 'expense-tracker-offline'
const STORE = 'snapshots'
/** What a ledger's copy is keyed by, followed by its owner (`ledgerSnapshot.ts`). */
export const LEDGER_KEY_PREFIX = 'ledger:'
/**
 * Bump whenever `ExpenseDataset` gains a required field. A snapshot written by
 * an older build is missing that field, and the code reading it back — e.g.
 * `buildLookup`, which maps over every collection — would throw on `undefined`
 * and white-screen the app on the first load after a deploy. Discarding a
 * stale snapshot costs one network fetch; not discarding it costs the session.
 */
// Version 3 predates `labels`, which buildLookup now maps over. Version 4 predates
// `settings.goalLevers`, which the Goals page reads the length of. Version 5 predates
// `GoalScenario.contributionSchedule`, which every projection and the editor's draft read. Version 6
// predates `GoalScenario.homeCarryRate`, which Rent vs buy and the draft read. Version 7 predates
// `GoalScenario.retirementYears`, which the drawdown chart and the draft read. Version 8 predates
// `settings.marketVolatility`, which the spread card and the Assumptions card read.
export const SNAPSHOT_VERSION = 9

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'key' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'))
  })
}

/** What a request to the store answers. */
export const asked = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })

/**
 * Resolves with what `fn` does, as soon as it is done. With `on disk`, only once the browser says that what it wrote is
 * there, so that it outlives the browser being killed and the power going.
 */
export async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T>,
  until: 'done' | 'on disk' = 'done',
): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode, until === 'on disk' ? { durability: 'strict' } : undefined)
    const store = tx.objectStore(STORE)
    const work = fn(store)
    work.then((value) => until === 'done' && resolve(value), reject)
    tx.oncomplete = () => {
      db.close()
      work.then(resolve, reject)
    }
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}
