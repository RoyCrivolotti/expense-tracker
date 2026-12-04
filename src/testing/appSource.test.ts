import { describe, expect, it, vi } from 'vitest'
import { hasLedgerParts } from '../data/dataSource'
import { WHOLE_DATASET_READ, appSource } from './appSource'
import { makeDataset, makeTransaction } from './factories'

describe('appSource', () => {
  it('serves the dataset in parts, and can be written to unless the test says not', async () => {
    const source = appSource(makeDataset({ transactions: [makeTransaction({ id: 1 }), makeTransaction({ id: 2 })] }))
    expect(hasLedgerParts(source)).toBe(true)
    expect((await source.readReferencePart()).rowCount).toBe(2)
    expect(source.canWrite).toBe(true)
    expect(appSource(makeDataset(), { canWrite: false }).canWrite).toBe(false)
  })

  it('throws on a read of the whole dataset', () => {
    expect(() => appSource(makeDataset()).load()).toThrow(WHOLE_DATASET_READ)
  })

  it('answers the writes the test hands it, and a read the test answers in its own way', async () => {
    const deleteTransaction = vi.fn().mockResolvedValue(undefined)
    const source = appSource(makeDataset(), {
      deleteTransaction,
      readReferencePart: () => Promise.reject(new Error('down')),
    })
    await source.deleteTransaction?.(7)
    expect(deleteTransaction).toHaveBeenCalledWith(7)
    await expect(source.readReferencePart()).rejects.toThrow('down')
  })

  it('serves what a test saved on it, and asks a dataset given as a function again on every read', async () => {
    const kept = appSource(makeDataset())
    kept.dataset = makeDataset({ transactions: [makeTransaction({ id: 1 })] })
    expect((await kept.readReferencePart()).rowCount).toBe(1)

    let saved = makeDataset()
    const asked = appSource(() => saved)
    expect((await asked.readReferencePart()).rowCount).toBe(0)
    saved = makeDataset({ transactions: [makeTransaction({ id: 1 })] })
    expect((await asked.readReferencePart()).rowCount).toBe(1)
    expect(asked.dataset).toBe(saved)
  })
})
