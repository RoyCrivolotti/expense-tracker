import { describe, expect, it, vi } from 'vitest'
import { makeAttachment, makeDataset, makeFlag } from '../testing/factories'
import { buildLookup } from './format'

describe('day labels', () => {
  // The formatters are made when the module loads, so it is loaded again under each zone.
  it.each(['America/Los_Angeles', 'UTC', 'Pacific/Auckland'])('name the day itself on a device in %s', async (zone) => {
    const was = process.env.TZ
    process.env.TZ = zone
    try {
      vi.resetModules()
      const { formatDayLabel, shortDayLabel } = await import('./format')
      expect([formatDayLabel('2026-11-09'), shortDayLabel('2026-11-09')]).toEqual(['Mon 9 Nov', '9 Nov'])
    } finally {
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
      vi.resetModules()
    }
  })
})

describe('buildLookup — flags', () => {
  it('finds a flag by id', () => {
    const flag = makeFlag({ id: 3, name: 'Work travel' })
    const lookup = buildLookup(makeDataset({ flags: [flag] }))

    expect(lookup.flag(3)).toEqual(flag)
  })

  it('returns undefined for a flag that is not in the dataset', () => {
    // The row renderer calls this for every transaction, including ones whose
    // flag was deleted in another tab — it must not throw.
    const lookup = buildLookup(makeDataset({ flags: [makeFlag({ id: 1 })] }))

    expect(lookup.flag(99)).toBeUndefined()
  })

  it('returns undefined when the owner has no flags at all', () => {
    expect(buildLookup(makeDataset()).flag(1)).toBeUndefined()
  })
})

describe('buildLookup — attachments', () => {
  it('groups receipts by transaction', () => {
    const dataset = makeDataset({
      attachments: [
        makeAttachment({ id: 1, transactionId: 10 }),
        makeAttachment({ id: 2, transactionId: 10 }),
        makeAttachment({ id: 3, transactionId: 11 }),
      ],
    })

    expect(
      buildLookup(dataset)
        .attachments(10)
        .map((a) => a.id),
    ).toEqual([1, 2])
  })

  it('is empty for a transaction with none', () => {
    expect(buildLookup(makeDataset()).attachments(10)).toEqual([])
  })

  it('returns the same empty result for an unknown transaction', () => {
    const dataset = makeDataset({ attachments: [makeAttachment({ id: 1, transactionId: 10 })] })

    expect(buildLookup(dataset).attachments(999)).toEqual([])
  })
})
