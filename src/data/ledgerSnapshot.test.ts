import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seriesFromTransactions } from '../domain/engine/recurringSeries'
import { adversarialLedger } from '../testing/adversarialLedger'
import { type FakeIndexedDb, installFakeIndexedDb } from '../testing/fakeIndexedDb'
import { makeAttachment } from '../testing/factories'
import { memorySource } from '../testing/ledgerSource'
import { noteAccountHere } from './accountHere'
import { type HeldLedger, holdParts, holdReceipts } from './ledgerHold'
import { readLedgerParts } from './ledgerLoader'
import {
  LEDGER_SNAPSHOT_FORMAT,
  isUsableLedgerSnapshot,
  loadLedgerSnapshot,
  saveLedgerSnapshot,
} from './ledgerSnapshot'
import { LEAVING_KEY, STILL_LEAVING_MS } from './leaving'
import { noteLeaving } from './noteLeaving'
import { SNAPSHOT_VERSION } from './offlineCache'
import { noteNamed } from './unusedDays'

let fake: FakeIndexedDb

beforeEach(() => {
  fake = installFakeIndexedDb()
})

afterEach(() => {
  fake.uninstall()
})

const WINDOWED = { dataMonths: 13 }

async function held(): Promise<HeldLedger> {
  const base = holdParts(await readLedgerParts(memorySource(adversarialLedger()), { policy: WINDOWED }))
  const id = Number(Object.keys(base.attachmentCounts)[0])
  return holdReceipts(base, id, [makeAttachment({ id: 77, transactionId: id })])
}

const records = () => [...(fake.stores.get('snapshots')?.values() ?? [])] as Array<Record<string, unknown>>

describe('saveLedgerSnapshot and loadLedgerSnapshot', () => {
  it('give back what was saved, with its maps, the month it was showing and when it was saved', async () => {
    const saved = await held()
    expect(await saveLedgerSnapshot('alex@example.com', saved, '2026-03')).toBe(true)
    const loaded = await loadLedgerSnapshot('alex@example.com')
    expect(loaded!.held).toEqual(saved)
    expect(loaded!.held.rows).toBeInstanceOf(Map)
    expect(loaded!.held.receipts.get(Number(Object.keys(saved.attachmentCounts)[0]))![0]!.id).toBe(77)
    expect(loaded!.viewed).toBe('2026-03')
    expect(new Date(loaded!.savedAt).getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('says on the copy of a computer that its days count, and adds nothing to any other', async () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (
        key: string,
        value: string,
      ) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    })
    const saved = await held()
    for (const [account, days] of [
      [null, 7],
      ['u1041', 60],
      ['u1041', 7],
    ] as const) {
      noteAccountHere(account)
      noteNamed('u1041', days)
      await saveLedgerSnapshot('u1041', saved, '2026-03')
      expect(records()[0]!.unusedDays).toBe(account !== null && days === 7 ? 7 : undefined)
      expect((await loadLedgerSnapshot('u1041'))!.held).toEqual(saved)
    }
    vi.unstubAllGlobals()
  })

  it('gives back the series saved with a window, and none when it was saved without them', async () => {
    const saved = await held()
    const series = seriesFromTransactions(adversarialLedger().transactions)
    expect(series.length).toBeGreaterThan(0)
    await saveLedgerSnapshot('alex@example.com', saved, '2026-03', series)
    expect((await loadLedgerSnapshot('alex@example.com'))!.series).toEqual(series)
    await saveLedgerSnapshot('alex@example.com', saved, '2026-03')
    expect((await loadLedgerSnapshot('alex@example.com'))!.series).toBeNull()
  })

  it('discards a copy from before the series were kept, so nothing reads a copy that lacks them', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    const record = records()[0]!
    delete (record.ledger as Record<string, unknown>).series
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])

    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.format = 1
    expect(LEDGER_SNAPSHOT_FORMAT).toBeGreaterThan(1)
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
  })

  it('discards a copy of a ledger an older build held in full, which has no list of sums, and opens one with an empty list', async () => {
    await saveLedgerSnapshot('alex@example.com', { ...(await held()), cells: [] }, '2026-03')
    expect((await loadLedgerSnapshot('alex@example.com'))!.held.cells).toEqual([])
    ;(records()[0]!.ledger as Record<string, unknown>).cells = null
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])
  })

  it('has nothing for an owner that never saved one', async () => {
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
  })

  it('keeps one record per owner and only the current owner’s', async () => {
    const saved = await held()
    await saveLedgerSnapshot('alex@example.com', saved, '2026-03')
    await saveLedgerSnapshot('sam@example.com', saved, '2026-04')
    expect(records().map((r) => r.key)).toEqual(['ledger:sam@example.com'])
    expect((await loadLedgerSnapshot('sam@example.com'))!.viewed).toBe('2026-04')
  })

  it('removes every record that names someone else when it opens for a person, their own or not', async () => {
    const saved = await held()
    await saveLedgerSnapshot('sam@example.com', saved, '2026-04')
    fake.stores.get('snapshots')!.set('latest', { key: 'latest', version: SNAPSHOT_VERSION, owner: 'sam@example.com' })

    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])
    expect(await loadLedgerSnapshot('sam@example.com')).toBeNull()
  })

  it('leaves the person’s own record where it is when it opens for them', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    expect((await loadLedgerSnapshot('alex@example.com'))!.viewed).toBe('2026-03')
    expect(records().map((r) => r.key)).toEqual(['ledger:alex@example.com'])
  })

  it('removes the copy of the whole dataset that an older build kept, which nothing opens any more', async () => {
    fake.stores.set(
      'snapshots',
      new Map([['latest', { key: 'latest', version: SNAPSHOT_VERSION, owner: 'alex@example.com' }]]),
    )
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    expect(records().map((r) => r.key)).toEqual(['ledger:alex@example.com'])
  })

  it('leaves that older copy where it is when the ledger could not be saved', async () => {
    fake.stores.set('snapshots', new Map([['latest', { key: 'latest', version: SNAPSHOT_VERSION }]]))
    fake.failNext('getAllKeys')
    expect(await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')).toBe(false)
    expect(records().map((r) => r.key)).toEqual(['latest'])
  })

  it('keeps the tips put away, and opens a snapshot from before they existed as having no list, with no version bump', async () => {
    const saved = await held()
    const settings = { ...saved.reference.settings, tipsSeen: ['getting-started'] }
    await saveLedgerSnapshot('alex@example.com', { ...saved, reference: { ...saved.reference, settings } }, '2026-03')
    expect((await loadLedgerSnapshot('alex@example.com'))!.held.reference.settings.tipsSeen).toEqual([
      'getting-started',
    ])

    // `tipsSeen` is optional on purpose: a snapshot written by a build from before it has no such key and must still open.
    const stored = records()[0]!.ledger as { reference: { settings: Record<string, unknown> } }
    delete stored.reference.settings.tipsSeen
    const older = await loadLedgerSnapshot('alex@example.com')
    expect(older!.held.rowCount).toBe(saved.rowCount)
    expect(older!.held.reference.settings).not.toHaveProperty('tipsSeen')
  })

  it('discards a snapshot written by a build that read the dataset differently, and removes it', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.version = SNAPSHOT_VERSION - 1
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])
  })

  it('discards a copy saved before a series carried its newest amounts, which the review of payments reads', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.format = 2
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
  })

  it('discards a snapshot in another ledger format', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.format = LEDGER_SNAPSHOT_FORMAT + 1
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])
  })

  it('discards a record under this owner’s key that names someone else', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.owner = 'sam@example.com'
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
    expect(records()).toEqual([])
  })

  it('discards a record that is not the shape of a snapshot', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    records()[0]!.ledger = { reference: {} }
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
  })

  it('never throws when it cannot write, so a load that worked is not turned into one that failed', async () => {
    fake.failNext('put')
    await expect(saveLedgerSnapshot('alex@example.com', await held(), '2026-03')).resolves.toBe(false)
    fake.failNext('getAllKeys')
    await expect(saveLedgerSnapshot('alex@example.com', await held(), '2026-03')).resolves.toBe(false)
  })

  it('has nothing to show when it cannot read, and does not throw', async () => {
    await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')
    fake.failNext('get')
    await expect(loadLedgerSnapshot('alex@example.com')).resolves.toBeNull()
  })

  it('does nothing in a browser without IndexedDB', async () => {
    fake.uninstall()
    expect(await saveLedgerSnapshot('alex@example.com', await held(), '2026-03')).toBe(false)
    expect(await loadLedgerSnapshot('alex@example.com')).toBeNull()
  })
})

describe('isUsableLedgerSnapshot', () => {
  it('rejects what is not an object, and a missing record', () => {
    for (const value of [undefined, null, 'x', 3, []])
      expect(isUsableLedgerSnapshot(value, 'alex@example.com')).toBe(false)
  })
})

describe('an account that is no longer the one signed in, once the store has opened', () => {
  const kept = new Map<string, string>()
  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (
        key: string,
        value: string,
      ) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is not saved, and does not remove the copy of the one who is', async () => {
    const theirs = await held()
    noteAccountHere('u1042')
    await saveLedgerSnapshot('u1042', theirs, '2026-03')
    noteAccountHere('u1041')
    const late = saveLedgerSnapshot('u1041', theirs, '2026-03')
    noteAccountHere('u1042')
    expect(await late).toBe(false)
    expect(records().map((record) => record.owner)).toEqual(['u1042'])
  })

  it('is not opened, and does not remove the copy of the one who is', async () => {
    noteAccountHere('u1042')
    await saveLedgerSnapshot('u1042', await held(), '2026-03')
    noteAccountHere('u1041')
    const late = loadLedgerSnapshot('u1041')
    noteAccountHere('u1042')
    expect(await late).toBeNull()
    expect(records().map((record) => record.owner)).toEqual(['u1042'])
  })
  it.each([
    ['a moment after they asked to leave are not saved over the note', 0, false, null],
    ['once the server has had its time are, and the note goes', STILL_LEAVING_MS, true, '2026-03'],
  ])('rows that are read %s', async (_, ago, saved, opens) => {
    noteAccountHere('u1041')
    await noteLeaving('u1041', 'signed-out', Date.now() - ago)
    localStorage.removeItem(LEAVING_KEY)
    expect(await saveLedgerSnapshot('u1041', await held(), '2026-03')).toBe(saved)
    expect((await loadLedgerSnapshot('u1041'))?.viewed ?? null).toBe(opens)
  })
  it('is not opened while they may have left, and stays where it is until the server has said', async () => {
    noteAccountHere('u1041')
    await saveLedgerSnapshot('u1041', await held(), '2026-03')
    const stayed = await noteLeaving('u1041', 'signed-out')
    expect(await loadLedgerSnapshot('u1041')).toBeNull()
    stayed()
    await fake.settled()
    expect(await loadLedgerSnapshot('u1041')).not.toBeNull()
  })
})
