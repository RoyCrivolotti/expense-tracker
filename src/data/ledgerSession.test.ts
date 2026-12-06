import { describe, expect, it, vi } from 'vitest'
import { HYDRATED_DATA_MONTHS, type HydrationPolicy, assembleRows, buildLedger } from '../domain/ledger'
import type { Ledger } from '../domain/ledger'
import { sortedMonths } from '../domain/engine/dates'
import { withoutFlag } from '../domain/engine/flagGroups'
import type { ExpenseDataset, Transaction } from '../domain/types'
import {
  patchAfterAccountDelete,
  patchAfterCategoryDelete,
  patchAfterFlag,
  patchAfterFlagDelete,
  patchAfterLabelDelete,
} from '../ui/referencePatches'
import {
  patchAfterAttachmentAdd,
  patchAfterBulkUpdate,
  patchAfterStatementPaid,
  patchAfterTransactionCreate,
  patchAfterTransactionUpdate,
} from '../ui/datasetPatches'
import {
  patchAfterInstallmentPlanCreate,
  patchAfterInstallmentPlanDelete,
  patchAfterInstallmentPlanUpdate,
} from '../ui/planningPatches'
import { adversarialLedger } from '../testing/adversarialLedger'
import { makeAttachment, makeTransaction } from '../testing/factories'
import { comparable, memorySource, type TestSource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { holdParts, ledgerOfHeld } from './ledgerHold'
import { readLedgerParts } from './ledgerLoader'
import { LedgerSession } from './ledgerSession'
import { rangesOfMonths } from './ledgerSessionHelpers'

const WINDOWED: HydrationPolicy = { fullBelowRows: 0, dataMonths: HYDRATED_DATA_MONTHS }
const FULL: HydrationPolicy = { fullBelowRows: 1_000_000, dataMonths: HYDRATED_DATA_MONTHS }
const dataset = adversarialLedger()
const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
const newest = months.at(-1)!

function listsOf(ledger: Ledger) {
  const { real, linear } = assembleRows(ledger)
  return { real: comparable(real), linear: comparable(linear) }
}

/**
 * Holds the answer to the next calls of a kind until the test lets it through. The ledger is read when the
 * call is made, so a write the test makes after that is one the answer does not know of: the case a refresh
 * has to survive.
 */
function gated(source: TestSource) {
  const gate = new Map<string, Promise<void>>()
  const hold = (kind: 'reference' | 'months' | 'cube') => {
    let release = () => {}
    gate.set(kind, new Promise<void>((resolve) => (release = resolve)))
    return () => {
      release()
      gate.delete(kind)
    }
  }
  const late = async <T>(
    kind: string,
    answer: Promise<T>,
  ): Promise<T> => {
    const result = await answer
    const pending = gate.get(kind)
    if (pending) await pending
    return result
  }
  const read = {
    reference: source.readReferencePart.bind(source),
    months: source.readMonthsPart.bind(source),
    cube: source.readCubePart.bind(source),
  }
  source.readReferencePart = () => late('reference', read.reference())
  source.readMonthsPart = (range) => late('months', read.months(range))
  source.readCubePart = (range) => late('cube', read.cube(range))
  return hold
}

const calls = (
  source: TestSource,
  prefix: string,
) => source.calls.filter((c) => c.startsWith(prefix))
const flush = () => new Promise((resolve) => setTimeout(resolve, 5))

const row = (
  id: number,
  month: string,
  over: Partial<Transaction> = {},
) => makeTransaction({ id, date: `${month}-12`, budgetMonth: month, description: `New ${id}`, ...over })

describe('rangesOfMonths', () => {
  it('joins consecutive months and keeps the gaps apart', () => {
    expect(rangesOfMonths(['2026-03', '2026-01', '2026-02', '2026-05', '2026-05'])).toEqual([
      { from: '2026-01', to: '2026-03' },
      { from: '2026-05', to: '2026-05' },
    ])
    expect(rangesOfMonths([])).toEqual([])
  })
})

describe('LedgerSession, opening and looking at months', () => {
  it('opens on the newest month with the window around it', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    await session.open()
    const { held, viewed } = session.getState()
    expect(viewed).toBe(newest)
    expect(held!.rows.size).toBe(HYDRATED_DATA_MONTHS)
  })

  it('reads the window of another month when it is shown, with a loading state while it does, and keeps the newest window', async () => {
    const source = memorySource(dataset)
    const release = gated(source)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    const states: boolean[] = []
    session.subscribe(() => states.push(session.getState().hydrating))
    const open = release('months')
    const shown = session.view(months[20]!)
    await flush()
    expect(session.getState().hydrating).toBe(true)
    expect(session.getState().viewed).toBe(months[20])
    open()
    await shown
    const { held, hydrating } = session.getState()
    expect(hydrating).toBe(false)
    expect(states).toContain(true)
    expect(held!.rows.has(months[20]!)).toBe(true)
    expect(held!.rows.has(newest)).toBe(true)
    expect(calls(source, 'months:').length).toBeGreaterThan(0)
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(dataset, held!.rows.keys())))
  })

  it('reads nothing when the month shown is already held, or for a ledger held in full', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    await session.view(newest)
    expect(source.calls).toEqual([])
    const small = memorySource(syntheticLedger({ months: 12, perMonth: 10, seed: 1 }))
    const full = new LedgerSession(small)
    await full.open()
    small.calls.length = 0
    await full.view('2020-01')
    expect(small.calls).toEqual([])
  })

  it('gives up the least recently used months beyond the cap and never the ones the screens want', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED, maxHeldMonths: 20 })
    await session.open()
    for (const month of [months[5]!, months[30]!, months[45]!, months[12]!]) await session.view(month)
    const { held } = session.getState()
    expect(held!.rows.size).toBeLessThanOrEqual(26)
    expect(held!.rows.has(months[12]!)).toBe(true)
    expect(held!.rows.has(newest)).toBe(true)
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(dataset, held!.rows.keys())))
  })

  it('does not give up the months the first read took as rows, which have no sums, though the cap is passed', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED, maxHeldMonths: 20 })
    await session.open(months[30])
    for (const month of [months[5]!, months[45]!, months[12]!, months[22]!]) await session.view(month)
    const { held } = session.getState()
    expect(held!.rows.has(months[30]!)).toBe(true)
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(dataset, held!.rows.keys())))
  })

  it('leaves the sums of the months it reads as rows out of its first read, and reads every month’s on a refresh', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const sums = () => new Set(session.getState().held!.cells!.map((cell) => cell.budgetMonth))
    const heldAsRows = [...session.getState().held!.rows.keys()]
    expect(heldAsRows.length).toBeGreaterThan(0)
    for (const month of heldAsRows) expect(sums().has(month), month).toBe(false)
    await session.refresh()
    for (const month of session.getState().held!.months) expect(sums().has(month), month).toBe(true)
  })

  it('still holds the sums that mark a window when one rows request covers every month of a small ledger', async () => {
    // Fifteen months asked for as a window and its newest year come as one request for all of them, which leaves no month for sums.
    const small = syntheticLedger({ months: 15, perMonth: 3, seed: 2 })
    const source = memorySource(small)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open(sortedMonths(small.transactions.map((t) => t.budgetMonth))[0])
    expect(calls(source, 'months:')).toHaveLength(1)
    expect(session.getState().held!.cells).not.toBeNull()
  })

  it('reads the ledger again when a month it reads comes back under another revision', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    source.before = (call) => {
      if (call.startsWith('months:') && source.revision === 'r0') source.move('r1')
    }
    await session.view(months[10]!)
    expect(calls(source, 'reference').length).toBeGreaterThan(0)
    expect(session.getState().held!.revision).toBe('r1')
    expect(session.getState().held!.rows.has(months[10]!)).toBe(true)
  })

  it('reads the ledger again, not a month, when a write has made its revision unknown', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    session.patch((d) => patchAfterTransactionCreate(d, row(900_001, newest)))
    expect(session.getState().held!.revision).toBeNull()
    source.calls.length = 0
    await session.view(months[10]!)
    expect(calls(source, 'reference').length).toBeGreaterThan(0)
    expect(session.getState().held!.rows.has(months[10]!)).toBe(true)
  })
})

describe('LedgerSession, a month being read and a write to it', () => {
  it('reads the month again when a row was added to it while it was being read', async () => {
    const source = memorySource(dataset)
    const release = gated(source)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const month = months[10]!
    const added = row(900_008, month, { amountCents: 3_333 })
    const open = release('months')
    const shown = session.view(month)
    await flush()
    source.dataset = { ...dataset, transactions: [...dataset.transactions, added] }
    session.patch((d) => patchAfterTransactionCreate(d, added))
    // The sums of the month are read again and give the revision back before the rows arrive.
    await flush()
    expect(session.getState().held!.revision).toBe('r0')
    open()
    await shown
    await flush()
    const rows = session.getState().held!.rows.get(month)
    expect(rows?.some((t) => t.id === added.id)).toBe(true)
    expect(rows).toHaveLength(dataset.transactions.filter((t) => t.budgetMonth === month).length + 1)
  })
})

describe('LedgerSession, receipts', () => {
  const small = syntheticLedger({ months: 12, perMonth: 10, seed: 1 })
  const withCounts = small.attachments.map((a) => a.transactionId)
  const ids = [...new Set(withCounts)]

  async function opened() {
    const source = memorySource(small)
    const session = new LedgerSession(source)
    await session.open()
    source.calls.length = 0
    return { source, session }
  }

  it('has read no list when it opens, and reads the lists asked for once each', async () => {
    const { source, session } = await opened()
    expect(session.getState().held!.receipts.size).toBe(0)
    session.loadReceipts([ids[0]!, ids[1]!])
    session.loadReceipts([ids[0]!])
    await flush()
    expect(calls(source, 'receipts:').sort()).toEqual([`receipts:${ids[0]}`, `receipts:${ids[1]}`].sort())
    const { held } = session.getState()
    expect(held!.receipts.get(ids[0]!)!.map((a) => a.id)).toEqual(
      small.attachments.filter((a) => a.transactionId === ids[0]).map((a) => a.id),
    )
    session.loadReceipts([ids[0]!])
    await flush()
    expect(calls(source, 'receipts:')).toHaveLength(2)
  })

  it('reads nothing for a transaction that has no receipts', async () => {
    const { source, session } = await opened()
    const none = small.transactions.find((t) => !withCounts.includes(t.id))!
    session.loadReceipts([none.id])
    await flush()
    expect(calls(source, 'receipts:')).toEqual([])
  })

  it('reads many lists a few at a time and holds every one', async () => {
    const { session } = await opened()
    session.loadReceipts(ids)
    await flush()
    await flush()
    expect(session.getState().held!.receipts.size).toBe(ids.length)
    expect(session.getState().held!.attachmentCounts).toEqual(
      Object.fromEntries(ids.map((id) => [id, small.attachments.filter((a) => a.transactionId === id).length])),
    )
  })

  describe('many lists at once', () => {
    const many = {
      ...small,
      attachments: small.transactions
        .slice(0, 10)
        .flatMap((t, i) => [
          makeAttachment({ id: 100 + i * 2, transactionId: t.id }),
          makeAttachment({ id: 101 + i * 2, transactionId: t.id }),
        ]),
    }
    const manyIds = many.transactions.slice(0, 10).map((t) => t.id)

    async function openedMany() {
      const source = memorySource(many)
      const session = new LedgerSession(source)
      await session.open()
      source.calls.length = 0
      return { source, session }
    }

    it('reads them in one request for every receipt, and holds each list', async () => {
      const { source, session } = await openedMany()
      session.loadReceipts(manyIds)
      await flush()
      expect(calls(source, 'receipts')).toEqual(['receipts'])
      const { held } = session.getState()
      for (const id of manyIds) expect(held!.receipts.get(id)!.map((a) => a.transactionId)).toEqual([id, id])
      expect(held!.receipts.size).toBe(manyIds.length)
      expect(ledgerOfHeld(held!).reference.attachments).toHaveLength(20)
    })

    it('reads a few lists one by one, as before', async () => {
      const { source, session } = await openedMany()
      session.loadReceipts(manyIds.slice(0, 3))
      await flush()
      expect(calls(source, 'receipts').sort()).toEqual(
        manyIds
          .slice(0, 3)
          .map((id) => `receipts:${id}`)
          .sort(),
      )
    })

    it('holds an empty list, and a count that matches it, for a transaction whose receipts were deleted meanwhile', async () => {
      const { source, session } = await openedMany()
      const gone = manyIds[0]!
      source.dataset = { ...many, attachments: many.attachments.filter((a) => a.transactionId !== gone) }
      session.loadReceipts(manyIds)
      await flush()
      const { held } = session.getState()
      expect(held!.receipts.get(gone)).toEqual([])
      expect(held!.attachmentCounts[gone]).toBeUndefined()
      expect(held!.receipts.get(manyIds[1]!)).toHaveLength(2)
    })

    it('reports a failed request and holds no list, so the lists are asked for again next time', async () => {
      const { source, session } = await openedMany()
      const read = source.readReceiptsPart.bind(source)
      source.readReceiptsPart = () => Promise.reject(new Error('offline'))
      session.loadReceipts(manyIds)
      await flush()
      expect(session.getState().error).toBe('offline')
      expect(session.getState().held!.receipts.size).toBe(0)
      source.readReceiptsPart = read
      session.loadReceipts(manyIds)
      await flush()
      expect(session.getState().held!.receipts.size).toBe(manyIds.length)
    })
  })

  describe('every receipt, for a window that holds only some rows', () => {
    const long = syntheticLedger({ months: 20, perMonth: 10, seed: 6 })
    const oldest = sortedMonths(long.transactions.map((t) => t.budgetMonth))[0]!
    const old = long.transactions.find((t) => t.budgetMonth === oldest && t.flagId == null && t.planId == null)!
    const withOld = {
      ...long,
      attachments: [...long.attachments, makeAttachment({ id: 9_001, transactionId: old.id })],
    }

    it('counts only the receipts of the rows it holds, and reads every one in one request, once', async () => {
      const source = memorySource(withOld)
      const session = new LedgerSession(source, { policy: WINDOWED })
      await session.open()
      source.calls.length = 0
      expect(session.getState().held!.attachmentCounts[old.id]).toBeUndefined()
      session.loadEveryReceipt()
      await flush()
      const held = session.getState().held!
      expect(calls(source, 'receipts')).toEqual(['receipts'])
      expect(held.everyReceipt).toBe(true)
      expect(
        ledgerOfHeld(held)
          .reference.attachments.map((a) => a.id)
          .sort(),
      ).toEqual(withOld.attachments.map((a) => a.id).sort())
      session.loadEveryReceipt()
      await flush()
      expect(calls(source, 'receipts')).toEqual(['receipts'])
    })

    it('reads them all again after a read of the whole ledger, which holds no receipts', async () => {
      const source = memorySource(withOld)
      const session = new LedgerSession(source, { policy: WINDOWED })
      await session.open()
      session.loadEveryReceipt()
      await flush()
      await session.refresh()
      expect(session.getState().held!.everyReceipt).toBeUndefined()
    })
  })

  describe('a read of every receipt that fails', () => {
    it('is noted until a later read works, which the next call makes', async () => {
      const source = memorySource(small)
      const read = source.readReceiptsPart.bind(source)
      source.readReceiptsPart = vi.fn().mockRejectedValueOnce(new Error('down')).mockImplementation(read)
      const session = new LedgerSession(source, { policy: WINDOWED })
      await session.open()
      session.loadEveryReceipt()
      await flush()
      expect(session.getState().receiptsFailed).toBe(true)
      expect(session.getState().held!.everyReceipt).toBeUndefined()
      session.loadEveryReceipt()
      await flush()
      expect(session.getState().receiptsFailed).toBe(false)
      expect(session.getState().held!.everyReceipt).toBe(true)
    })

    it('is not noted for the lists of a few transactions, which only the screen that asked for them shows', async () => {
      const source = memorySource(small)
      source.readReceiptsPart = vi.fn().mockRejectedValue(new Error('down'))
      const session = new LedgerSession(source, { policy: WINDOWED })
      await session.open()
      session.loadReceipts([ids[0]!])
      await flush()
      expect(session.getState().error).toBe('down')
      expect(session.getState().receiptsFailed).toBe(false)
    })
  })

  it('reports a list that cannot be read and holds the others', async () => {
    const { source, session } = await opened()
    const read = source.readReceiptsPart.bind(source)
    source.readReceiptsPart = (id) => (id === ids[0] ? Promise.reject(new Error('offline')) : read(id))
    session.loadReceipts([ids[0]!])
    await flush()
    expect(session.getState().error).toBe('offline')
    expect(session.getState().held!.receipts.has(ids[0]!)).toBe(false)
    session.loadReceipts([ids[1]!])
    await flush()
    expect(session.getState().held!.receipts.has(ids[1]!)).toBe(true)
  })

  it('reads the whole list when a receipt is added to a transaction whose list was not read, and keeps the one added', async () => {
    const { source, session } = await opened()
    const id = ids[0]!
    const added = makeAttachment({ id: 9_001, transactionId: id })
    source.dataset = { ...small, attachments: [...small.attachments, added] }
    session.patch((d) => patchAfterAttachmentAdd(d, added))
    expect(
      session
        .getState()
        .held!.receipts.get(id)!
        .map((a) => a.id),
    ).toEqual([9_001])
    await flush()
    expect(calls(source, 'receipts:')).toEqual([`receipts:${id}`])
    const list = session
      .getState()
      .held!.receipts.get(id)!
      .map((a) => a.id)
    expect(list).toEqual([...small.attachments.filter((a) => a.transactionId === id).map((a) => a.id), 9_001])
    expect(session.getState().held!.attachmentCounts[id]).toBe(list.length)
  })

  it('does nothing before the ledger is open', async () => {
    const source = memorySource(small)
    const session = new LedgerSession(source)
    session.loadReceipts([ids[0]!])
    await flush()
    expect(source.calls).toEqual([])
  })
})

describe('LedgerSession, holding a snapshot', () => {
  async function restored() {
    const source = memorySource(dataset)
    const first = new LedgerSession(source, { policy: WINDOWED })
    await first.open()
    const held = first.getState().held!
    const session = new LedgerSession(source, { policy: WINDOWED })
    source.calls.length = 0
    session.restore(held, newest)
    return { source, session, held }
  }

  it('shows what was kept and says so', async () => {
    const { session, held } = await restored()
    expect(session.getState()).toMatchObject({ held, viewed: newest, offline: true, error: null })
  })

  it('reads nothing when the month shown changes, but follows it', async () => {
    const { source, session } = await restored()
    await session.view(months[5]!)
    expect(source.calls).toEqual([])
    expect(session.getState().viewed).toBe(months[5])
    expect(session.getState().hydrating).toBe(false)
  })

  it('refuses a write, so nothing shown offline is changed', async () => {
    const { source, session, held } = await restored()
    session.patch((d) => ({ ...d, settings: { ...d.settings, openingCashCents: 1 } }))
    expect(session.getState().held).toBe(held)
    expect(source.calls).toEqual([])
  })

  it('asks for no receipt lists', async () => {
    const { source, session } = await restored()
    session.loadReceipts(Object.keys(session.getState().held!.attachmentCounts).map(Number))
    await flush()
    expect(source.calls).toEqual([])
  })

  it('leaves the snapshot when a refresh reads, and takes the new ledger', async () => {
    const { source, session } = await restored()
    source.move('r9')
    await session.refresh()
    expect(session.getState().offline).toBe(false)
    expect(session.getState().held!.revision).toBe('r9')
  })

  it('stays on the snapshot when a refresh cannot read', async () => {
    const { source, session, held } = await restored()
    source.readReferencePart = () => Promise.reject(new Error('offline'))
    await expect(session.refresh()).rejects.toThrow('offline')
    expect(session.getState()).toMatchObject({ held, offline: true })
  })

  it('is online after an ordinary open', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    await session.open()
    expect(session.getState().offline).toBe(false)
  })
})

describe('LedgerSession, a month that cannot be read', () => {
  it('reports the failure, stops hydrating and keeps what it holds, without rejecting', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const before = session.getState().held
    source.readMonthsPart = () => Promise.reject(new Error('offline'))
    await expect(session.view(months[10]!)).resolves.toBeUndefined()
    const state = session.getState()
    expect(state.error).toBe('offline')
    expect(state.hydrating).toBe(false)
    expect(state.viewed).toBe(months[10])
    expect(state.held).toBe(before)
  })

  it('reports a failed full read after a write the same way, with hydrating on while it ran', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    session.patch((d) => ({
      ...d,
      transactions: d.transactions.map((t, i) => (i === 0 ? { ...t, description: 'x' } : t)),
    }))
    source.readReferencePart = () => Promise.reject(new Error('down'))
    const seen: boolean[] = []
    session.subscribe(() => seen.push(session.getState().hydrating))
    await session.view(months[10]!)
    expect(seen).toContain(true)
    expect(session.getState().error).toBe('down')
    expect(session.getState().hydrating).toBe(false)
  })
})

describe('LedgerSession, writes', () => {
  it('shows a write at once, and reads again the sums of the months it moved', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    const old = months[3]!
    const added = row(900_002, old)
    const truth: ExpenseDataset = { ...dataset, transactions: [...dataset.transactions, added] }
    source.dataset = truth
    session.patch((d) => patchAfterTransactionCreate(d, added))
    expect(session.getState().held!.rowCount).toBe(dataset.transactions.length + 1)
    await flush()
    expect(calls(source, 'cube:')).toEqual([`cube:${old}..${old}`])
    const { held } = session.getState()
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(truth, held!.rows.keys())))
    expect(held!.revision).toBe('r0')
  })

  it('reads no sums for a change to a month that is held', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    const target = [...session.getState().held!.rows.get(newest)!].find((t) => t.description !== '')!
    session.patch((d) => patchAfterTransactionUpdate(d, { ...target, description: 'Renamed' }))
    await flush()
    expect(source.calls).toEqual([])
    expect(
      session
        .getState()
        .held!.rows.get(newest)!
        .find((t) => t.id === target.id)!.description,
    ).toBe('Renamed')
  })

  it('ignores a patch that changes nothing', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    await session.open()
    const before = session.getState()
    session.patch((d) => structuredClone(d))
    expect(session.getState()).toBe(before)
  })

  it('reads sums for a change made while a read of them is on its way, and drops the old answer', async () => {
    const source = memorySource(dataset)
    const release = gated(source)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    const first = row(900_003, months[3]!)
    const second = row(900_004, months[4]!)
    let truth: ExpenseDataset = { ...dataset, transactions: [...dataset.transactions, first] }
    source.dataset = truth
    const open = release('cube')
    session.patch((d) => patchAfterTransactionCreate(d, first))
    await flush()
    truth = { ...truth, transactions: [...truth.transactions, second] }
    source.dataset = truth
    session.patch((d) => patchAfterTransactionCreate(d, second))
    open()
    await flush()
    await flush()
    const { held } = session.getState()
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(truth, held!.rows.keys())))
  })

  it('never keeps sums read before a later write to the same month', async () => {
    const source = memorySource(dataset)
    const release = gated(source)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const old = months[3]!
    const first = row(900_006, old, { amountCents: 1_111 })
    const second = row(900_007, old, { amountCents: 2_222 })
    let truth: ExpenseDataset = { ...dataset, transactions: [...dataset.transactions, first] }
    source.dataset = truth
    const open = release('cube')
    session.patch((d) => patchAfterTransactionCreate(d, first))
    await flush()
    truth = { ...truth, transactions: [...truth.transactions, second] }
    source.dataset = truth
    session.patch((d) => patchAfterTransactionCreate(d, second))
    open()
    await flush()
    await flush()
    const { held } = session.getState()
    expect(held!.cells!.filter((c) => c.budgetMonth === old)).toEqual(
      buildLedger(truth, []).cells.filter((c) => c.budgetMonth === old),
    )
  })

  it('reports a failed read of sums and keeps what it holds', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.readCubePart = () => Promise.reject(new Error('offline'))
    session.patch((d) => patchAfterTransactionCreate(d, row(900_005, months[2]!)))
    await flush()
    expect(session.getState().error).toBe('offline')
    expect(session.getState().held!.rowCount).toBe(dataset.transactions.length + 1)
  })
})

describe('LedgerSession, a write the server answered with more than the patch shows', () => {
  it('reads the ledger again after a flag is deleted, and holds what the server holds', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const flagged = session.getState().held!.pinned.find((t) => t.flagId != null)!
    const flagId = flagged.flagId!
    // The server unflags the rows, which stop being pinned; the old ones among them are summed instead.
    const truth: ExpenseDataset = {
      ...dataset,
      flags: dataset.flags.filter((f) => f.id !== flagId),
      transactions: dataset.transactions.map((t) => (t.flagId === flagId ? withoutFlag(t) : t)),
    }
    source.dataset = truth
    source.move('r5')
    source.calls.length = 0
    session.patch((d) => patchAfterFlagDelete(d, flagId))
    await flush()
    await flush()
    expect(calls(source, 'reference')).toHaveLength(1)
    const { held } = session.getState()
    expect(held!.revision).toBe('r5')
    expect(held!.pinned.some((t) => t.flagId === flagId)).toBe(false)
    expect(listsOf(ledgerOfHeld(held!))).toEqual(listsOf(buildLedger(truth, held!.rows.keys())))
  })

  it('reads the ledger again after a plan is added, to pick up the instalments the server inserted', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    session.patch((d) =>
      patchAfterInstallmentPlanCreate(d, {
        id: 9_001,
        description: 'Laptop',
        totalCount: 6,
        amountCents: 1_000,
        accountId: 1,
        categoryId: 1,
        type: 'expense',
        anchorBudgetMonth: newest,
        startInstallmentIndex: 1,
        active: true,
      }),
    )
    await flush()
    expect(calls(source, 'reference')).toHaveLength(1)
  })

  it('reads nothing again after a write the patch shows in full', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.calls.length = 0
    session.patch((d) => ({ ...d, settings: { ...d.settings, openingCashCents: 1 } }))
    await flush()
    expect(source.calls).toEqual([])
  })

  it('leaves no month waiting for sums once the whole read has brought them', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    // Deleting a flag unpins its rows, so the old months they sit in are summed and wait for sums.
    const flagId = session
      .getState()
      .held!.pinned.find((t) => t.flagId != null && !session.getState().held!.rows.has(t.budgetMonth))!.flagId!
    let truth: ExpenseDataset = {
      ...dataset,
      flags: dataset.flags.filter((f) => f.id !== flagId),
      transactions: dataset.transactions.map((t) => (t.flagId === flagId ? withoutFlag(t) : t)),
    }
    source.dataset = truth
    session.patch((d) => patchAfterFlagDelete(d, flagId))
    await flush()
    await flush()
    const added = row(900_010, months[5]!)
    truth = { ...truth, transactions: [...truth.transactions, added] }
    source.dataset = truth
    source.calls.length = 0
    session.patch((d) => patchAfterTransactionCreate(d, added))
    await flush()
    expect(calls(source, 'cube:')).toEqual([`cube:${months[5]}..${months[5]}`])
  })
})

describe('LedgerSession, a refresh and a write at once', () => {
  async function opened() {
    const source = memorySource(dataset)
    const release = gated(source)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    return { source, release, session }
  }

  it('does not put the old rows back over a row written while it was reading, and ends with the written row', async () => {
    const { source, release, session } = await opened()
    const target = [...session.getState().held!.rows.get(newest)!].find((t) => t.amountCents > 0)!
    const seen: Array<string | undefined> = []
    const open = release('months')
    const refreshing = session.refresh()
    await flush()
    const renamed = { ...target, description: 'Renamed while reading' }
    source.dataset = { ...dataset, transactions: dataset.transactions.map((t) => (t.id === target.id ? renamed : t)) }
    session.patch((d) => patchAfterTransactionUpdate(d, renamed))
    session.subscribe(() =>
      seen.push(
        session
          .getState()
          .held!.rows.get(newest)
          ?.find((t) => t.id === target.id)?.description,
      ),
    )
    open()
    await refreshing
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((description) => description === 'Renamed while reading')).toBe(true)
    const { held } = session.getState()
    expect(held!.rows.get(newest)!.find((t) => t.id === target.id)!.description).toBe('Renamed while reading')
    expect(held!.revision).toBe('r0')
  })

  it('does not put the old settings back over a setting written while it was reading', async () => {
    const { source, release, session } = await opened()
    const seen: number[] = []
    const open = release('reference')
    const refreshing = session.refresh()
    await flush()
    // The write reached the server first, as it does before the screens patch it in.
    source.dataset = { ...dataset, settings: { ...dataset.settings, openingCashCents: 4242 } }
    session.patch((d) => ({ ...d, settings: { ...d.settings, openingCashCents: 4242 } }))
    session.subscribe(() => seen.push(session.getState().held!.reference.settings.openingCashCents))
    open()
    await refreshing
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((cents) => cents === 4242)).toBe(true)
    expect(session.getState().held!.reference.settings.openingCashCents).toBe(4242)
  })

  it('takes what a refresh read when nothing was written meanwhile', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.move('r7')
    source.dataset = { ...dataset, transactions: dataset.transactions.slice(1) }
    await session.refresh()
    expect(session.getState().held!.revision).toBe('r7')
    expect(session.getState().held!.rowCount).toBe(dataset.transactions.length - 1)
  })
})

describe('LedgerSession, two refreshes at once', () => {
  /** Holds every read of rows separately, so a test answers them in the order it likes. */
  function holdEachRead(source: TestSource) {
    const waiting: Array<() => void> = []
    const read = source.readMonthsPart.bind(source)
    source.readMonthsPart = async (range) => {
      const answer = await read(range)
      await new Promise<void>((resolve) => waiting.push(resolve))
      return answer
    }
    return waiting
  }

  it('keeps the answer of the refresh that started last when an older one answers after it', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const target = [...session.getState().held!.rows.get(newest)!].find((t) => t.amountCents > 0)!
    const waiting = holdEachRead(source)
    const older = session.refresh()
    await flush()
    const olderReads = waiting.length
    expect(olderReads).toBeGreaterThan(0)
    // A write reaches the server, and the refresh that starts after it reads it.
    const renamed = { ...target, description: 'Renamed on the server' }
    source.dataset = { ...dataset, transactions: dataset.transactions.map((t) => (t.id === target.id ? renamed : t)) }
    source.move('r1')
    const newer = session.refresh()
    await flush()
    expect(waiting.length).toBe(2 * olderReads)
    for (const release of waiting.slice(olderReads)) release()
    await newer
    const fresh = new LedgerSession(memorySource(source.dataset), { policy: WINDOWED })
    await fresh.open()
    const descriptionOf = () =>
      session
        .getState()
        .held!.rows.get(newest)!
        .find((t) => t.id === target.id)!.description
    expect(descriptionOf()).toBe('Renamed on the server')
    for (const release of waiting.slice(0, olderReads)) release()
    await older
    expect(descriptionOf()).toBe('Renamed on the server')
    expect(session.getState().held!.revision).toBe('r1')
    expect(listsOf(ledgerOfHeld(session.getState().held!))).toEqual(listsOf(ledgerOfHeld(fresh.getState().held!)))
  })

  it('does not report the failure of an older refresh that a newer one has overtaken', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const read = source.readReferencePart.bind(source)
    let first = true
    let failOlder = () => {}
    source.readReferencePart = () => {
      if (!first) return read()
      first = false
      return new Promise((_, reject) => (failOlder = () => reject(new Error('the older read failed'))))
    }
    const older = session.refresh()
    await flush()
    await session.refresh()
    failOlder()
    await expect(older).resolves.toBeUndefined()
    expect(session.getState().error).toBeNull()
  })

  it('still reports a refresh that fails when no newer one has started', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.readReferencePart = () => Promise.reject(new Error('the read failed'))
    await expect(session.refresh()).rejects.toThrow('the read failed')
  })

  it('ends with the newer answer too when the older refresh answers first', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const waiting = holdEachRead(source)
    const older = session.refresh()
    await flush()
    const olderReads = waiting.length
    source.move('r1')
    source.dataset = { ...dataset, transactions: dataset.transactions.slice(1) }
    const newer = session.refresh()
    await flush()
    for (const release of waiting.slice(0, olderReads)) release()
    await flush()
    for (const release of waiting.slice(olderReads)) release()
    await Promise.all([older, newer])
    expect(session.getState().held!.revision).toBe('r1')
    expect(session.getState().held!.rowCount).toBe(dataset.transactions.length - 1)
  })
})

describe('LedgerSession, a ledger that outgrows being held in full', () => {
  const rows = dataset.transactions.length
  /** Full while the ledger has no more rows than it has now. */
  const FULL_UP_TO_NOW: HydrationPolicy = { fullBelowRows: rows, dataMonths: HYDRATED_DATA_MONTHS }

  it('holds a ledger that fits in full, and a larger one as a window, from the first read', async () => {
    const full = new LedgerSession(memorySource(dataset), { policy: FULL_UP_TO_NOW })
    await full.open()
    expect(full.getState().held!.cells).toBeNull()
    const windowed = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    await windowed.open()
    expect(windowed.getState().held!.cells).not.toBeNull()
  })

  it('takes a window in when a refresh finds the ledger grown past the full size', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: FULL_UP_TO_NOW })
    await session.open()
    source.move('r1')
    source.dataset = { ...dataset, transactions: [...dataset.transactions, row(900_100, newest)] }
    await session.refresh()
    expect(session.getState().held!.cells).not.toBeNull()
    expect(session.getState().held!.rowCount).toBe(rows + 1)
  })

  it('holds a snapshot of a window as it holds one of every row', async () => {
    const windowed = holdParts(await readLedgerParts(memorySource(dataset), { policy: WINDOWED }))
    const full = holdParts(await readLedgerParts(memorySource(dataset), { policy: FULL_UP_TO_NOW }))
    for (const snapshot of [windowed, full]) {
      const session = new LedgerSession(memorySource(dataset), { policy: FULL_UP_TO_NOW })
      session.restore(snapshot, newest)
      expect(session.getState().held).toBe(snapshot)
      expect(session.getState().offline).toBe(true)
    }
  })
})

describe('LedgerSession, what a write changed', () => {
  it('says whether the write changed rows, which a list read from the server must read again', async () => {
    const session = new LedgerSession(memorySource(dataset), { policy: WINDOWED })
    expect(session.patch((d) => d)).toBe(false)
    await session.open()
    const target = [...session.getState().held!.rows.get(newest)!][0]!
    expect(session.patch((d) => patchAfterTransactionUpdate(d, { ...target, description: 'Renamed' }))).toBe(true)
    expect(session.patch((d) => ({ ...d, settings: { ...d.settings, openingCashCents: 4242 } }))).toBe(false)
    expect(session.patch((d) => d)).toBe(false)
  })
})

describe('LedgerSession, an empty ledger', () => {
  it('opens with nothing held and no month', async () => {
    const empty: ExpenseDataset = { ...dataset, transactions: [] }
    const session = new LedgerSession(memorySource(empty))
    await session.open()
    expect(session.getState().held!.months).toEqual([])
    expect(session.getState().viewed).toBe('')
  })
})

/**
 * `dataset` with a category, an account and a label that only rows of the oldest month use, which a window does not
 * hold: what a delete of them reaches is rows the patch cannot show.
 */
const OLD = 9_999
function withOldOnly(): ExpenseDataset {
  const oldest = months[0]!
  const rows = dataset.transactions.filter(
    (t) => t.budgetMonth === oldest && t.type === 'expense' && !t.planId && t.flagId == null && !t.settledBy,
  )
  const used = new Set(rows.slice(0, 2).map((t) => t.id))
  return {
    ...dataset,
    categories: [...dataset.categories, { id: OLD, name: 'Old', monthlyBudgetCents: 0, sortOrder: 99, active: true }],
    accounts: [...dataset.accounts, { id: OLD, name: 'Old', kind: 'debit', settlement: 'immediate', active: true }],
    labels: [...dataset.labels, { id: OLD, name: 'Old', color: '#10b981', sortOrder: 99, active: true }],
    transactions: dataset.transactions.map((t) =>
      used.has(t.id) ? { ...t, categoryId: OLD, accountId: OLD, labelIds: [OLD] } : t,
    ),
  }
}

type Write = (d: ExpenseDataset) => ExpenseDataset

/** Writes the server answers with more than the patch shows, as a screen makes them. */
const CASCADES: Array<[string, Write]> = [
  [
    'a plan deleted, whose instalments the server unlinks',
    (d) => patchAfterInstallmentPlanDelete(d, d.installmentPlans[0]!.id),
  ],
  [
    'a plan added, whose instalments the server inserts',
    (d) => patchAfterInstallmentPlanCreate(d, { ...d.installmentPlans[0]!, id: 9_001, description: 'Laptop' }),
  ],
  [
    'a plan changed',
    (d) =>
      patchAfterInstallmentPlanUpdate(d, {
        ...d.installmentPlans[0]!,
        totalCount: d.installmentPlans[0]!.totalCount + 1,
      }),
  ],
  [
    'a flag given an auto-label, which the server puts on the rows it flags',
    (d) => patchAfterFlag(d, { ...d.flags[0]!, autoLabelId: d.labels[0]!.id }),
  ],
  ['a flag deleted', (d) => patchAfterFlagDelete(d, d.flags[0]!.id)],
  [
    'a category deleted, its rows moved',
    (d) => patchAfterCategoryDelete(d, OLD, { reassignedToId: d.categories[0]!.id }),
  ],
  ['an account deleted, its rows moved', (d) => patchAfterAccountDelete(d, OLD, { reassignedToId: d.accounts[0]!.id })],
  ['a label deleted, taken off its rows', (d) => patchAfterLabelDelete(d, OLD)],
  [
    'a statement of the oldest month toggled, which changes whether its rows are posted',
    (d) => patchAfterStatementPaid(d, { accountId: 3, yearMonth: months[0]!, paid: true, paidOn: '2000-01-01' }),
  ],
  [
    'a row settled by a payment, which the server stamps with what it covered',
    (d) =>
      patchAfterBulkUpdate(d, [
        {
          ...d.transactions.find((t) => t.type === 'expense' && !t.settledBy && !t.planId)!,
          settledBy: d.transactions.find((t) => (t.reportCount ?? 0) > 0)!.id,
        },
      ]),
  ],
]

describe('LedgerSession, what patch() tells a screen, which reads its list again when it is true', () => {
  it.each(
    CASCADES.flatMap(([name, write]) => [
      [name, 'a ledger held in full', write, FULL] as const,
      [name, 'a window', write, WINDOWED] as const,
    ]),
  )('is true for %s, in %s', async (_name, _config, write, policy) => {
    const source = memorySource(withOldOnly())
    const session = new LedgerSession(source, { policy })
    await session.open()
    await flush()

    expect(session.patch(write)).toBe(true)
  })

  it('is false for a patch that changed nothing, and for a write to a held row the patch shows in full', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    const held = [...session.getState().held!.rows.values()]
      .flat()
      .find((t) => !t.planId && t.flagId == null && !t.settledBy)!

    expect(session.patch((d) => d)).toBe(false)
    expect(session.patch((d) => patchAfterTransactionUpdate(d, { ...held, notes: 'noted' }))).toBe(true)
    expect(session.patch((d) => ({ ...d, settings: { ...d.settings, openingCashCents: 7 } }))).toBe(false)
  })
})

describe('LedgerSession, overlapping views', () => {
  it('keeps hydrating on until every month it was asked for has been read, however the reads finish', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    // Each read of rows is let through by the test.
    const gates: Array<() => void> = []
    const read = source.readMonthsPart.bind(source)
    source.readMonthsPart = (range) =>
      new Promise((resolve, reject) =>
        gates.push(() => {
          void read(range).then(resolve, reject)
        }),
      )

    const first = session.view(months[8]!)
    const second = session.view(months[30]!)
    await flush()
    expect(gates.length).toBeGreaterThanOrEqual(2)

    gates[0]!()
    await first
    expect(session.getState().hydrating).toBe(true)
    expect(session.getState().held!.rows.has(months[30]!)).toBe(false)

    for (const open of gates.slice(1)) open()
    await second
    expect(session.getState().hydrating).toBe(false)
    expect(session.getState().held!.rows.has(months[30]!)).toBe(true)
  })

  it('turns hydrating off again when a read fails, and again when it is the last of several', async () => {
    const source = memorySource(dataset)
    const session = new LedgerSession(source, { policy: WINDOWED })
    await session.open()
    source.readMonthsPart = () => Promise.reject(new Error('down'))

    await Promise.all([session.view(months[8]!), session.view(months[30]!)])

    expect(session.getState().hydrating).toBe(false)
    expect(session.getState().error).toBe('down')
  })
})
