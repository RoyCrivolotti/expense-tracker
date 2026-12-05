import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultExpenseSettings } from '../engine'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import type { ExpenseDataset } from '../types'
import { LEDGER_KEY_PREFIX, SNAPSHOT_VERSION, withStore } from './offlineCache'
import { forgetSavedCopies, savedCopyOwner } from './savedCopy'

const ALICE = 'alice@example.com'
const BOB = 'bob@example.com'

const dataset = (): ExpenseDataset => ({
  flags: [],
  labels: [],
  attachments: [],
  categories: [],
  accounts: [],
  transactions: [],
  accountStatements: [],
  cashActuals: [],
  goalScenarios: [],
  installmentPlans: [],
  wealthAccounts: [],
  wealthCheckins: [],
  settings: defaultExpenseSettings(),
})

let fake: FakeIndexedDb

beforeEach(() => {
  fake = installFakeIndexedDb()
})
afterEach(() => {
  fake.uninstall()
  vi.unstubAllGlobals()
})

/** Puts a record in the store as it is, for the shapes a test needs that the app's own writers would not make. */
const put = (record: Record<string, unknown>) =>
  withStore(
    'readwrite',
    (store) =>
      new Promise<void>((resolve, reject) => {
        const request = store.put(record)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error ?? new Error('put failed'))
      }),
  )

/** A ledger's copy as far as these functions read one: the key, the version and the owner. */
const putLedgerCopy = (
  owner: string,
  version = SNAPSHOT_VERSION,
) => put({ key: `${LEDGER_KEY_PREFIX}${owner}`, version, owner })

const keys = () => [...(fake.stores.get('snapshots')?.keys() ?? [])]

/** The copy a build that loaded the whole dataset kept, under the one key it had. */
const putDatasetCopy = (owner: string) => put({ key: 'latest', version: SNAPSHOT_VERSION, owner, dataset: dataset() })

describe('whose copy this device keeps', () => {
  it('is no one’s when nothing was saved', async () => {
    expect(await savedCopyOwner()).toBeNull()
  })

  it('is the owner of the ledger’s copy', async () => {
    await putLedgerCopy(ALICE)

    expect(await savedCopyOwner()).toBe(ALICE)
  })

  it('is no one’s when all there is is the copy an older build kept of the whole dataset, which the app cannot open', async () => {
    await putDatasetCopy(ALICE)

    expect(await savedCopyOwner()).toBeNull()
  })

  it('does not count that older copy beside a ledger’s, whoever it names', async () => {
    await putDatasetCopy(ALICE)
    await putLedgerCopy(BOB)

    expect(await savedCopyOwner()).toBe(BOB)
  })

  it('is no one’s for a ledger copy this build cannot open, or one that names no one', async () => {
    await putLedgerCopy(ALICE, SNAPSHOT_VERSION - 1)
    expect(await savedCopyOwner()).toBeNull()

    await put({ key: `${LEDGER_KEY_PREFIX}${ALICE}`, version: SNAPSHOT_VERSION })
    expect(await savedCopyOwner()).toBeNull()
  })

  it('is no one’s when the copies name two people, since nothing here says which is holding the phone', async () => {
    await putLedgerCopy(ALICE)
    await putLedgerCopy(BOB)

    expect(await savedCopyOwner()).toBeNull()
  })

  it('is no one’s where the browser keeps no database, or the store cannot be read', async () => {
    await putLedgerCopy(ALICE)
    fake.failNext('get')
    expect(await savedCopyOwner()).toBeNull()

    vi.stubGlobal('indexedDB', undefined)
    expect(await savedCopyOwner()).toBeNull()
  })

  describe('when the store is slow', () => {
    afterEach(() => vi.useRealTimers())

    it('is no one’s after three seconds of a database that never opens', async () => {
      fake.hangOpen()
      vi.useFakeTimers()
      let answer: string | null | undefined
      void savedCopyOwner().then((owner) => (answer = owner))

      await vi.advanceTimersByTimeAsync(2999)
      expect(answer).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)

      expect(answer).toBeNull()
    })

    it('leaves no timer behind when the store answers', async () => {
      await putLedgerCopy(ALICE)
      vi.useFakeTimers()
      let answer: string | null | undefined
      void savedCopyOwner().then((owner) => (answer = owner))

      await vi.advanceTimersByTimeAsync(50)

      expect(answer).toBe(ALICE)
      expect(vi.getTimerCount()).toBe(0)
    })
  })
})

describe('forgetting the copies', () => {
  it('removes every ledger copy, and the copy an older build kept of the whole dataset', async () => {
    await putDatasetCopy(ALICE)
    await putLedgerCopy(ALICE)
    await putLedgerCopy(BOB)

    await forgetSavedCopies()

    expect(keys()).toEqual([])
    expect(await savedCopyOwner()).toBeNull()
  })

  it('has nothing to do for an empty store, and never throws', async () => {
    await expect(forgetSavedCopies()).resolves.toBeUndefined()

    await putLedgerCopy(ALICE)
    fake.failNext('delete')
    await expect(forgetSavedCopies()).resolves.toBeUndefined()

    vi.stubGlobal('indexedDB', undefined)
    await expect(forgetSavedCopies()).resolves.toBeUndefined()
  })
})
