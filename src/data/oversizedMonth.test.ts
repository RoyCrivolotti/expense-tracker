import { describe, expect, it, vi } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '../domain/data/ledgerParts'
import { HOLD_IN_FULL_ROWS } from '../domain/ledger'
import { makeDataset, makeTransaction } from '../testing/factories'
import { memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { readLedgerParts } from './ledgerLoader'
import { OversizedMonthError, refusingOversizedMonth } from './oversizedMonth'

const dataset = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })

const serving = (data = dataset) => Object.assign(memorySource(data), { canWrite: false })

describe('refusingOversizedMonth', () => {
  it('reads nothing itself: the reference is read once, by the session that opens', async () => {
    const source = serving()
    const refuse = vi.fn()
    const ledger = refusingOversizedMonth(source, refuse)
    expect(source.calls).toEqual([])
    await readLedgerParts(ledger)
    expect(source.calls.filter((call) => call === 'reference')).toHaveLength(1)
    expect(refuse).not.toHaveBeenCalled()
  })

  it('opens a ledger however many rows it has', async () => {
    const source = serving()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = async () => ({ ...(await read()), rowCount: HOLD_IN_FULL_ROWS + 1 })
    const refuse = vi.fn()
    await refusingOversizedMonth(source, refuse).readReferencePart()
    expect(refuse).not.toHaveBeenCalled()
  })

  describe('a month of more rows than one request returns', () => {
    const rowsIn = (
      month: string,
      rows: number,
      firstId = 1,
    ) =>
      Array.from({ length: rows }, (_, i) =>
        makeTransaction({ id: firstId + i, date: `${month}-10`, budgetMonth: month }),
      )
    const ledgerWith = (...months: ReturnType<typeof rowsIn>[]) => serving(makeDataset({ transactions: months.flat() }))

    /** The month the open was refused for, or null when the ledger opened. */
    async function refusedMonth(source: ReturnType<typeof serving>): Promise<string | null> {
      const refuse = vi.fn()
      const opened = await readLedgerParts(refusingOversizedMonth(source, refuse)).then(
        () => true,
        (error: unknown) => {
          expect(error).toBeInstanceOf(OversizedMonthError)
          return false
        },
      )
      expect(refuse).toHaveBeenCalledTimes(opened ? 0 : 1)
      return opened ? null : (refuse.mock.calls[0]?.[0] as string)
    }

    it('is named and the ledger is not opened, after one read of the reference and none of the rows', async () => {
      const source = ledgerWith(rowsIn('2026-09', MAX_ROWS_PER_REQUEST + 1))
      expect(await refusedMonth(source)).toBe('2026-09')
      expect(source.calls).toEqual(['reference'])
    })

    it('is the one named when the months around it are small', async () => {
      const source = ledgerWith(
        rowsIn('2026-10', 1, 1),
        rowsIn('2026-09', MAX_ROWS_PER_REQUEST + 1, 10),
        rowsIn('2026-01', 1, 900_000),
      )
      expect(await refusedMonth(source)).toBe('2026-09')
    })

    it('is refused when it is older than the months the open reads as rows', async () => {
      const recent = Array.from({ length: 14 }, (_, i) => {
        const month = `2026-${String(i + 1).padStart(2, '0')}`
        return i < 12 ? rowsIn(month, 1, 20_000 + i) : rowsIn(`2027-0${i - 11}`, 1, 20_000 + i)
      })
      const source = ledgerWith(rowsIn('2024-03', MAX_ROWS_PER_REQUEST + 1), ...recent)
      expect(await refusedMonth(source)).toBe('2024-03')
    })

    it('is not a month of exactly that many, nor the same rows spread over months', async () => {
      expect(await refusedMonth(ledgerWith(rowsIn('2026-09', MAX_ROWS_PER_REQUEST)))).toBeNull()
      const half = MAX_ROWS_PER_REQUEST / 2 + 1
      expect(await refusedMonth(ledgerWith(rowsIn('2026-09', half), rowsIn('2026-10', half, 10_000)))).toBeNull()
    })

    it('is looked for in the first reference that is read, and not in a later one', async () => {
      const source = ledgerWith(rowsIn('2026-09', 3))
      const refuse = vi.fn()
      const ledger = refusingOversizedMonth(source, refuse)
      await ledger.readReferencePart()
      const read = source.readReferencePart.bind(source)
      source.readReferencePart = async () => {
        const reference = await read()
        return { ...reference, rowsPerMonth: { ...reference.rowsPerMonth, '2026-09': MAX_ROWS_PER_REQUEST + 1 } }
      }
      await expect(ledger.readReferencePart()).resolves.toBeDefined()
      expect(refuse).not.toHaveBeenCalled()
    })
  })

  it('checks the first read that answers: one that failed is not it', async () => {
    const source = serving()
    const read = source.readReferencePart.bind(source)
    source.readReferencePart = () => Promise.reject(new Error('down'))
    const refuse = vi.fn()
    const ledger = refusingOversizedMonth(source, refuse)
    await expect(ledger.readReferencePart()).rejects.toThrow('down')
    source.readReferencePart = async () => {
      const reference = await read()
      const month = reference.months[0] ?? ''
      return { ...reference, rowsPerMonth: { ...reference.rowsPerMonth, [month]: MAX_ROWS_PER_REQUEST + 1 } }
    }
    await expect(ledger.readReferencePart()).rejects.toBeInstanceOf(OversizedMonthError)
    expect(refuse).toHaveBeenCalledTimes(1)
  })
})
