import { describe, expect, it } from 'vitest'
import { sortedMonths } from '../domain/engine/dates'
import { adversarialLedger } from '../testing/adversarialLedger'
import { memorySource } from '../testing/ledgerSource'
import { holdParts, holdReceipts } from './ledgerHold'
import { readLedgerParts } from './ledgerLoader'
import { NO_EPOCHS, bump, mergeRead, stillCurrent } from './ledgerResources'

describe('epochs', () => {
  it('count the writes to each resource on its own', () => {
    const later = bump(bump(NO_EPOCHS, ['rows']), ['rows', 'cube'])
    expect(later).toEqual({ reference: 0, rows: 2, cube: 1 })
    expect(NO_EPOCHS).toEqual({ reference: 0, rows: 0, cube: 0 })
  })

  it('say which resources a read may still replace', () => {
    expect(stillCurrent(NO_EPOCHS, bump(NO_EPOCHS, ['rows']))).toEqual({ reference: true, rows: false, cube: true })
    expect(stillCurrent(NO_EPOCHS, NO_EPOCHS)).toEqual({ reference: true, rows: true, cube: true })
  })
})

describe('mergeRead', () => {
  const dataset = adversarialLedger()
  const policy = { fullBelowRows: 0, dataMonths: 13 }
  async function twoStates() {
    const source = memorySource(dataset)
    const a = holdParts(await readLedgerParts(source, { policy }))
    source.move('r1')
    const b = holdParts(await readLedgerParts(source, { policy }))
    return { a, b }
  }

  it('takes everything and the new revision when nothing was written meanwhile', async () => {
    const { a, b } = await twoStates()
    const merged = mergeRead(a, b, { reference: true, rows: true, cube: true })
    expect(merged).toEqual(b)
  })

  it('keeps the rows written to meanwhile, takes the rest, and holds no revision', async () => {
    const { a, b } = await twoStates()
    const merged = mergeRead(a, b, { reference: true, rows: false, cube: true })
    expect(merged.rows).toBe(a.rows)
    expect(merged.pinned).toBe(a.pinned)
    expect(merged.reference).toBe(b.reference)
    expect(merged.cells).toBe(b.cells)
    expect(merged.revision).toBeNull()
  })

  it('keeps the reference written to meanwhile', async () => {
    const { a, b } = await twoStates()
    const merged = mergeRead(a, b, { reference: false, rows: true, cube: true })
    expect(merged.reference).toBe(a.reference)
    expect(merged.months).toBe(a.months)
    expect(merged.rows).toBe(b.rows)
    expect(merged.revision).toBeNull()
  })

  it('keeps the sums read for a write meanwhile', async () => {
    const { a, b } = await twoStates()
    const merged = mergeRead(a, b, { reference: true, rows: true, cube: false })
    expect(merged.cells).toBe(a.cells)
    expect(merged.revision).toBeNull()
  })

  it('keeps the rows of a month that has no sums when the sums are kept and the rows are replaced', async () => {
    const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
    const source = memorySource(dataset)
    // A first read on an old month leaves the sums of its window out; a later read is on the newest month.
    const first = holdParts(await readLedgerParts(source, { policy, viewed: months[20]!, omitHeldSums: true }))
    const later = holdParts(await readLedgerParts(source, { policy, viewed: months.at(-1)! }))
    const merged = mergeRead(first, later, { reference: true, rows: true, cube: false })
    const summed = new Set(merged.cells!.map((cell) => cell.budgetMonth))
    for (const month of merged.months) expect(merged.rows.has(month) || summed.has(month), month).toBe(true)
    for (const month of first.rows.keys())
      if (!summed.has(month)) expect(merged.rows.get(month)).toBe(first.rows.get(month))
  })

  it('replaces the rows when the sums are replaced too, since every month then has its sums', async () => {
    const months = sortedMonths(dataset.transactions.map((t) => t.budgetMonth))
    const source = memorySource(dataset)
    const first = holdParts(await readLedgerParts(source, { policy, viewed: months[20]!, omitHeldSums: true }))
    const later = holdParts(await readLedgerParts(source, { policy, viewed: months.at(-1)! }))
    expect(mergeRead(first, later, { reference: true, rows: true, cube: true }).rows).toBe(later.rows)
  })

  it('keeps a receipt list the new counts still agree with, and drops one they do not', async () => {
    const { a, b } = await twoStates()
    const id = Number(Object.keys(b.attachmentCounts)[0])
    const withLists = (count: number) =>
      holdReceipts(
        { ...a, attachmentCounts: { ...a.attachmentCounts } },
        id,
        Array.from({ length: count }, (_, i) => ({
          id: i + 1,
          transactionId: id,
          contentType: 'image/jpeg',
          byteSize: 1,
          createdAt: 'x',
          hasThumb: true,
        })),
      )
    const same = mergeRead(withLists(b.attachmentCounts[id]!), b, { reference: true, rows: true, cube: true })
    expect(same.receipts.has(id)).toBe(true)
    const other = mergeRead(withLists(b.attachmentCounts[id]! + 1), b, { reference: true, rows: true, cube: true })
    expect(other.receipts.has(id)).toBe(false)
  })

  it.each([
    { held: 'the revision read', kept: true },
    { held: 'an older revision', kept: false },
    { held: 'no known revision', kept: false },
  ])('of a saved copy at $held, keeps a receipt list the counts agree with: $kept', async ({ held, kept }) => {
    const { a, b } = await twoStates()
    const id = Number(Object.keys(b.attachmentCounts)[0])
    const list = Array.from({ length: b.attachmentCounts[id]! }, (_, i) => ({
      id: i + 1,
      transactionId: id,
      contentType: 'image/jpeg',
      byteSize: 1,
      createdAt: 'x',
      hasThumb: true,
    }))
    const revision = held === 'the revision read' ? b.revision : held === 'an older revision' ? a.revision : null
    const copy = { ...holdReceipts({ ...a, attachmentCounts: { ...a.attachmentCounts } }, id, list), revision }
    const all = { reference: true, rows: true, cube: true }
    expect(mergeRead(copy, b, all, true).receipts.has(id)).toBe(kept)
    // What a session read itself keeps the list either way: it was told of every change made here.
    expect(mergeRead(copy, b, all).receipts.has(id)).toBe(true)
  })
})
