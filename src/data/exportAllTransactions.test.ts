import { describe, expect, it, vi } from 'vitest'
import type { TransactionExportPart } from '../domain/data/ledgerParts'
import { EXPORT_CHUNK_ROWS } from '../domain/data/exportTables'
import type { ExpenseDataset } from '../domain/types'
import { makeDataset, makeTransaction } from '../testing/factories'
import { ExportStuckError, exportAllTransactions } from './exportAllTransactions'
import { inMemoryLedgerParts } from './inMemoryLedgerParts'
import { byApiOrder } from './ledgerReconcile'

const row = (
  id: number,
  date = '2025-01-10',
) => makeTransaction({ id, date, budgetMonth: date.slice(0, 7) })
type Chunk = TransactionExportPart

/** A source that answers the n-th call with the n-th chunk, whatever it is asked. */
function chunks(...answers: Chunk[]) {
  const asked: Array<{ after?: string; signal?: AbortSignal } | undefined> = []
  return {
    asked,
    readTransactionExport: vi.fn((request?: { after?: string; signal?: AbortSignal }) => {
      asked.push(request)
      return Promise.resolve(answers[asked.length - 1]!)
    }),
  }
}

describe('exportAllTransactions', () => {
  it('follows the cursor to the end and lists every row newest first, ties by id', async () => {
    const source = chunks(
      { revision: 'r', rows: [row(1, '2025-01-01'), row(2, '2025-03-01')], next: '2' },
      { revision: 'r', rows: [row(3, '2025-03-01'), row(4, '2024-12-31')], next: null },
    )
    const rows = await exportAllTransactions(source)
    expect(rows.map((r) => r.id)).toEqual([3, 2, 1, 4])
    expect(source.asked).toEqual([{}, { after: '2' }])
  })

  it('hands the signal to every read', async () => {
    const signal = new AbortController().signal
    const source = chunks({ revision: 'r', rows: [row(1)], next: '1' }, { revision: 'r', rows: [row(2)], next: null })
    await exportAllTransactions(source, signal)
    expect(source.asked.map((a) => a?.signal)).toEqual([signal, signal])
  })

  it('starts again when a later chunk was read under another revision, and keeps only the second walk', async () => {
    const source = chunks(
      { revision: 'a', rows: [row(1)], next: '1' },
      { revision: 'b', rows: [row(2)], next: null },
      { revision: 'b', rows: [row(1)], next: '1' },
      { revision: 'b', rows: [row(2), row(3)], next: null },
    )
    expect((await exportAllTransactions(source)).map((r) => r.id).sort()).toEqual([1, 2, 3])
    expect(source.asked.map((a) => a?.after)).toEqual([undefined, '1', undefined, '1'])
  })

  it('gives up after three walks that each found the ledger moved', async () => {
    const moving = Array.from({ length: 3 }, (_, i): Chunk[] => [
      { revision: `a${i}`, rows: [row(1)], next: '1' },
      { revision: `b${i}`, rows: [row(2)], next: null },
    ]).flat()
    const source = chunks(...moving)
    await expect(exportAllTransactions(source)).rejects.toThrow('kept changing')
    expect(source.readTransactionExport).toHaveBeenCalledTimes(6)
  })

  it('refuses a server that hands back a cursor it already followed, rather than reading for ever', async () => {
    const source = chunks(
      { revision: 'r', rows: [row(1)], next: '1' },
      { revision: 'r', rows: [row(2)], next: '2' },
      { revision: 'r', rows: [row(1)], next: '1' },
      { revision: 'r', rows: [row(2)], next: '2' },
    )
    await expect(exportAllTransactions(source)).rejects.toBeInstanceOf(ExportStuckError)
    expect(source.asked.map((a) => a?.after)).toEqual([undefined, '1', '2'])
  })

  it('passes a failed read on', async () => {
    const source = { readTransactionExport: () => Promise.reject(new Error('offline')) }
    await expect(exportAllTransactions(source)).rejects.toThrow('offline')
  })

  it('reads past the second chunk, following each cursor as the server gave it, and keeps every row once', async () => {
    // Cursors that are not row ids: the walk passes on what the server said, it does not work out its own.
    const source = chunks(
      { revision: 'r', rows: [row(1), row(2)], next: 'c-one' },
      { revision: 'r', rows: [row(3)], next: 'c-two' },
      { revision: 'r', rows: [row(4), row(5)], next: 'c-three' },
      { revision: 'r', rows: [row(6)], next: null },
    )
    const rows = await exportAllTransactions(source)
    expect(source.asked.map((a) => a?.after)).toEqual([undefined, 'c-one', 'c-two', 'c-three'])
    expect(rows.map((r) => r.id)).toEqual([6, 5, 4, 3, 2, 1])
  })

  it('starts again when the ledger moved by the third chunk, not only the second', async () => {
    const source = chunks(
      { revision: 'a', rows: [row(1)], next: '1' },
      { revision: 'a', rows: [row(2)], next: '2' },
      { revision: 'b', rows: [row(3)], next: null },
      { revision: 'b', rows: [row(1)], next: '1' },
      { revision: 'b', rows: [row(3)], next: null },
    )
    expect((await exportAllTransactions(source)).map((r) => r.id)).toEqual([3, 1])
    expect(source.readTransactionExport).toHaveBeenCalledTimes(5)
  })
})

describe('exportAllTransactions against a source that cuts real chunks', () => {
  const size = EXPORT_CHUNK_ROWS.transactions
  // More than two chunks, with dates that repeat across every join and ids not in date order, so a row lost or read
  // twice where two chunks meet, or a file in the wrong order, shows.
  const ledger = (count: number) =>
    makeDataset({
      transactions: Array.from({ length: count }, (_, i) => {
        const date = `2025-0${((i * 7) % 5) + 1}-1${i % 2}`
        return makeTransaction({ id: i + 1, date, budgetMonth: date.slice(0, 7) })
      }),
    })

  it('writes every row of the ledger exactly once, in the order a dataset lists them', async () => {
    const dataset = ledger(size * 2 + 5)
    const source = inMemoryLedgerParts(() => ({ dataset, revision: 'v1' }))
    const read = vi.spyOn(source, 'readTransactionExport')
    const rows = await exportAllTransactions(source)
    expect(read).toHaveBeenCalledTimes(3)
    expect(rows).toHaveLength(dataset.transactions.length)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(rows).toEqual([...dataset.transactions].sort(byApiOrder))
  })

  it('writes the ledger as it is after a write made between two chunks, not a mix of before and after', async () => {
    let held: ExpenseDataset = ledger(size * 2 + 5)
    let revision = 'v1'
    const source = inMemoryLedgerParts(() => ({ dataset: held, revision }))
    const read = source.readTransactionExport.bind(source)
    let calls = 0
    source.readTransactionExport = async (request) => {
      const chunk = await read(request)
      calls += 1
      // Another tab deletes the first row and adds one, once the first chunk has been read.
      if (calls === 1) {
        held = { ...held, transactions: [...held.transactions.filter((t) => t.id !== 1), row(9_999, '2025-02-10')] }
        revision = 'v2'
      }
      return chunk
    }
    const rows = await exportAllTransactions(source)
    expect(rows).toEqual([...held.transactions].sort(byApiOrder))
    expect(rows.some((r) => r.id === 1)).toBe(false)
  })
})
