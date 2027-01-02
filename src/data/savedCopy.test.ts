import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultExpenseSettings } from '../engine'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import type { ExpenseDataset } from '../types'
import { LEDGER_KEY_PREFIX, SNAPSHOT_VERSION, withStore } from './offlineCache'
import { noteAccountHere, noteSigningIn } from './accountHere'
import { noteLeaving } from './noteLeaving'
import { forgetSavedCopies, forgetUnusedCopy, savedCopyHere } from './savedCopy'
import { noteNamed } from './unusedDays'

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

/** Whose copy the app would open on. */
const savedCopyOwner = async () => (await savedCopyHere())?.owner ?? null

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

describe('a computer’s copy after 7 unused days', () => {
  const DAY = 24 * 60 * 60 * 1000
  const ago = (ms: number) => Date.now() - ms
  beforeEach(() => {
    const items = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (
        key: string,
        value: string,
      ) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    })
    noteAccountHere(ALICE)
  })

  it.each([
    ['just under', 7 * DAY - 60_000, false],
    ['just over', 7 * DAY, true],
  ])('%s the limit: says whether it may be shown, and removes it only then', async (_, unusedFor, unused) => {
    noteNamed(ALICE, 7, ago(unusedFor))
    await putLedgerCopy(ALICE)
    expect(await savedCopyHere()).toEqual({ owner: ALICE, unused })
    expect(keys()).toHaveLength(1)
    await forgetUnusedCopy()
    expect(keys()).toHaveLength(unused ? 0 : 1)
  })

  it('is no one’s, and stays in the store, for an account that may have left from this browser', async () => {
    await putLedgerCopy(ALICE)
    const stayed = await noteLeaving(ALICE, 'removed')
    expect(await savedCopyOwner()).toBeNull()
    expect(keys()).toContain(`${LEDGER_KEY_PREFIX}${ALICE}`)
    stayed()
    await fake.settled()
    expect(await savedCopyOwner()).toBe(ALICE)
  })

  it('a phone’s is never removed for being unused', async () => {
    noteNamed(ALICE, 60, ago(59 * DAY))
    await putLedgerCopy(ALICE)
    await forgetUnusedCopy()
    expect(await savedCopyHere()).toEqual({ owner: ALICE, unused: false })
  })

  it.each<[string, () => void]>([
    ['someone else has signed in since', () => noteAccountHere(BOB)],
    ['the same person has', () => noteNamed(ALICE, 7)],
    ['someone is just signing in', () => noteSigningIn()],
  ])('stays when %s', async (_, since) => {
    vi.stubGlobal('sessionStorage', localStorage)
    noteNamed(ALICE, 7, ago(8 * DAY))
    await putLedgerCopy(ALICE)
    since()
    await forgetUnusedCopy()
    expect(keys()).toEqual([`${LEDGER_KEY_PREFIX}${ALICE}`])
  })

  it('leaves another person’s copy, and what names nobody', async () => {
    noteNamed(ALICE, 7, ago(8 * DAY))
    await putLedgerCopy(ALICE)
    await put({ ...{ version: SNAPSHOT_VERSION, owner: BOB, unusedDays: 7 }, key: `${LEDGER_KEY_PREFIX}${BOB}` })
    await put({ key: 'latest' })
    await forgetUnusedCopy()
    expect(keys()).toEqual([`${LEDGER_KEY_PREFIX}${BOB}`, 'latest'])
  })

  it('never throws, with no database or one that fails', async () => {
    noteNamed(ALICE, 7, ago(8 * DAY))
    await putLedgerCopy(ALICE)
    fake.failNext('get')
    await expect(forgetUnusedCopy()).resolves.toBeUndefined()
    vi.stubGlobal('indexedDB', undefined)
    await expect(forgetUnusedCopy()).resolves.toBeUndefined()
  })
})
