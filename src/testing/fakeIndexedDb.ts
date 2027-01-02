/**
 * Just enough of IndexedDB for code that opens one database, creates a store in `onupgradeneeded` and reads
 * and writes it in transactions, one after another in the order they were made: `get`, `put`, `delete` and
 * `getAllKeys`, with values copied the way the real one copies them. Requests answer on a later tick and a transaction completes once its requests have, so code
 * that depends on the order of events behaves as it does in a browser. `failNext` makes the next call to a
 * method fail, for the paths that must survive a full disk or a blocked store, and `hangOpen` makes opening the
 * database never answer, for the ones that must survive a store that is stuck; `openAfter` makes it answer late, as a
 * store busy with another tab's transaction does. `settled` waits until nothing is in
 * flight, for a test that must know a clean-up has run to its end before it says something did not happen.
 */
type Entries = Map<IDBValidKey, unknown>

export interface FakeIndexedDb {
  /** The stores of the database, by name, as plain maps, for a test to look at or seed. */
  stores: Map<string, Entries>
  failNext(
    method: 'get' | 'put' | 'delete' | 'getAllKeys',
    error?: Error,
  ): void
  /** From now on `indexedDB.open` returns a request that neither succeeds nor fails. */
  hangOpen(): void
  /** From now on `indexedDB.open` answers `ms` of the clock late. */
  openAfter(ms: number): void
  /** Resolves once no request has been in flight for a few turns. Call it after anything lazy the code under test loads has loaded. */
  settled(): Promise<void>
  uninstall(): void
}

/** What the requests of one fake database share: its stores, the calls told to fail, and how many are in flight. */
interface Shared {
  stores: Map<string, Entries>
  failures: Map<string, Error>
  inFlight: { n: number }
  /** The transactions that have not ended, the oldest first: the others wait for it. */
  open: { n: number }[]
}

function request<T>(
  shared: Shared,
  method: string,
  pending: { n: number },
  run: () => T,
): IDBRequest<T> {
  const req = {
    result: undefined as T,
    error: null as Error | null,
    onsuccess: null as null | (() => void),
    onerror: null as null | (() => void),
  }
  pending.n += 1
  shared.inFlight.n += 1
  const answer = () => {
    if (shared.open[0] !== pending) return void setTimeout(answer, 0)
    const failure = shared.failures.get(method)
    shared.failures.delete(method)
    try {
      if (failure) throw failure
      req.result = run()
      req.onsuccess?.()
    } catch (error) {
      req.error = error as Error
      req.onerror?.()
    }
    pending.n -= 1
    shared.inFlight.n -= 1
  }
  setTimeout(answer, 0)
  return req as unknown as IDBRequest<T>
}

function storeApi(
  shared: Shared,
  name: string,
  pending: { n: number },
): IDBObjectStore {
  const entries = shared.stores.get(name)!
  return {
    get: (key: IDBValidKey) => request(shared, 'get', pending, () => structuredClone(entries.get(key))),
    put: (value: { key: IDBValidKey }) =>
      request(shared, 'put', pending, () => (entries.set(value.key, structuredClone(value)), value.key)),
    delete: (key: IDBValidKey) => request(shared, 'delete', pending, () => void entries.delete(key)),
    getAllKeys: () => request(shared, 'getAllKeys', pending, () => [...entries.keys()]),
  } as unknown as IDBObjectStore
}

/** The one database there is. */
function databaseOf(shared: Shared) {
  return {
    createObjectStore: (name: string) => void shared.stores.set(name, new Map()),
    close: () => undefined,
    transaction(name: string) {
      const pending = { n: 0 }
      shared.open.push(pending)
      const tx = {
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        error: null as Error | null,
        objectStore: () => storeApi(shared, name, pending),
      }
      const settle = () => {
        if (pending.n > 0) return void setTimeout(settle, 0)
        shared.open.splice(shared.open.indexOf(pending), 1)
        tx.oncomplete?.()
      }
      setTimeout(settle, 1)
      return tx
    },
  }
}

export function installFakeIndexedDb(): FakeIndexedDb {
  const shared: Shared = { stores: new Map(), failures: new Map(), inFlight: { n: 0 }, open: [] }
  let hanging = false
  let late = 0
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  const db = databaseOf(shared)

  const factory = {
    open() {
      const req = {
        result: db,
        error: null,
        onsuccess: null as null | (() => void),
        onupgradeneeded: null as null | (() => void),
        onerror: null,
      }
      if (hanging) return req
      setTimeout(() => {
        if (shared.stores.size === 0) req.onupgradeneeded?.()
        req.onsuccess?.()
      }, late)
      return req
    },
  }
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: factory })

  return {
    stores: shared.stores,
    failNext: (
      method,
      error = new Error(`${method} failed`),
    ) => void shared.failures.set(method, error),
    hangOpen: () => void (hanging = true),
    openAfter: (ms) => void (late = ms),
    settled: async () => {
      for (let quiet = 0; quiet < 3; quiet = shared.inFlight.n === 0 ? quiet + 1 : 0)
        await new Promise((resolve) => setTimeout(resolve, 0))
    },
    uninstall: () => {
      if (original) Object.defineProperty(globalThis, 'indexedDB', original)
      else Reflect.deleteProperty(globalThis, 'indexedDB')
    },
  }
}
