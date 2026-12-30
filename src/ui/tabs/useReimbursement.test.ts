import { renderHook, waitFor } from '@testing-library/react'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeFlag, makeTransaction } from '#src/testing/factories.ts'
import { netSpendCents } from '#src/domain/engine/transactions.ts'
import type { FlagGroup } from '#src/domain/engine/flagGroups.ts'
import { useReimbursement } from './useReimbursement'

const rows = [makeTransaction({ id: 1, flagId: 4, amountCents: 10_000 })]
const group: FlagGroup = {
  flag: makeFlag({ id: 4, name: 'Work travel' }),
  transactions: rows,
  count: rows.length,
  totalCents: netSpendCents(rows),
}

const payment = {
  date: '2026-06-14',
  budgetMonth: '2026-06',
  description: 'Reimbursement — Work travel',
  accountId: 1,
  categoryId: 2,
  amountCents: 10_000,
}

describe('useReimbursement', () => {
  it('closes the sheet once the payment is recorded', async () => {
    const actions = makeActions()
    const { result } = renderHook(() => useReimbursement(actions))

    act(() => result.current.open(group))
    expect(result.current.group).toBe(group)

    act(() => result.current.record(payment, [1]))

    await waitFor(() => expect(result.current.group).toBeNull())
    expect(result.current.busy).toBe(false)
  })

  it('records it as a refund, which is what nets it against the spending', () => {
    const actions = makeActions()
    const { result } = renderHook(() => useReimbursement(actions))

    act(() => result.current.open(group))
    act(() => result.current.record(payment, [1]))

    expect(actions.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'refund', cancelled: false }),
      expect.stringMatching(/^[0-9a-f]{32}$/),
    )
  })

  it('keeps the sheet open and says nothing was recorded when it is refused', async () => {
    // The payment is rolled back, so the user has to be told it did not happen
    // — the sheet used to just sit there.
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
    })
    const { result } = renderHook(() => useReimbursement(actions))

    act(() => result.current.open(group))
    act(() => result.current.record(payment, [1]))

    await waitFor(() => expect(result.current.error).toContain('Nothing was recorded'))
    expect(result.current.error).toContain('A line was deleted')
    expect(result.current.group).toBe(group)
    expect(result.current.busy).toBe(false)
  })

  it('clears a stale error when the sheet is closed', async () => {
    const actions = makeActions({
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
    })
    const { result } = renderHook(() => useReimbursement(actions))

    act(() => result.current.open(group))
    act(() => result.current.record(payment, [1]))
    await waitFor(() => expect(result.current.error).not.toBeNull())

    act(() => result.current.cancel())

    expect(result.current.error).toBeNull()
    expect(result.current.group).toBeNull()
  })

  it('does nothing at all in a read-only session', () => {
    const { result } = renderHook(() => useReimbursement(undefined))

    act(() => result.current.record(payment, [1]))

    expect(result.current.busy).toBe(false)
  })
})

describe('a payment for a claim that got no answer', () => {
  const lost = () => new TypeError('Failed to fetch')
  /** A server that saves the refund, and whose marking of the lines ends as `ends` says, in turn. */
  function claim(
    flagId: number,
    ends: { create?: unknown[]; mark?: unknown[] },
  ) {
    const inTurn = (list: unknown[] = []) =>
      vi.fn(() => {
        const end = list.shift()
        return end instanceof Error ? Promise.reject(end) : Promise.resolve(end as never)
      })
    const actions = makeActions({ createTransaction: inTurn(ends.create), updateTransactions: inTurn(ends.mark) })
    const of: FlagGroup = { ...group, flag: makeFlag({ id: flagId, name: 'Work travel' }) }
    const sheet = () => renderHook(() => useReimbursement(actions)).result
    const press = async (
      result: ReturnType<typeof sheet>,
      amountCents: number,
      lines: number[],
    ) => {
      act(() => result.current.record({ ...payment, amountCents }, lines))
      await waitFor(() => expect(result.current.busy).toBe(false))
    }
    return { actions, of, sheet, press }
  }
  const row = makeTransaction({ id: 99 })

  it('is sent again as it was, with its amount and its lines, whatever is ticked or typed since', async () => {
    const { actions, of, sheet, press } = claim(11, { create: [row], mark: [lost(), []] })
    const result = sheet()
    act(() => result.current.open(of))
    await press(result, 5_000, [1, 2])
    expect(result.current.unanswered).toMatchObject({ input: { amountCents: 5_000 }, transactionIds: [1, 2] })
    await press(result, 3_000, [1])
    expect(actions.createTransaction).toHaveBeenCalledTimes(1)
    expect(vi.mocked(actions.updateTransactions).mock.calls.map(([ids]) => ids)).toEqual([
      [1, 2],
      [1, 2],
    ])
    expect(actions.updateTransaction).not.toHaveBeenCalled()
    expect(result.current.group).toBeNull()
  })

  it('never says that nothing was recorded, for as long as no answer comes', async () => {
    const { actions, of, sheet, press } = claim(12, { create: [lost(), lost(), new ApiError('Slow down', 429)] })
    const result = sheet()
    act(() => result.current.open(of))
    for (const amount of [5_000, 4_500, 4_500]) {
      await press(result, amount, [1])
      expect(result.current.error).toBeNull()
      expect(result.current.unanswered?.input.amountCents).toBe(5_000)
    }
    expect(new Set(vi.mocked(actions.createTransaction).mock.calls.map((call) => JSON.stringify(call))).size).toBe(1)
    act(() => result.current.leave())
  })

  it('is still that one when the sheet, or the tab, is closed and opened again', async () => {
    const { actions, of, sheet, press } = claim(13, { create: [lost(), lost(), row] })
    const first = sheet()
    act(() => first.current.open(of))
    await press(first, 5_000, [1])
    act(() => first.current.cancel())
    act(() => first.current.open(of))
    expect(first.current.unanswered?.input.amountCents).toBe(5_000)
    await press(first, 5_000, [1])
    const another = sheet()
    act(() => another.current.open(of))
    expect(another.current.unanswered?.input.amountCents).toBe(5_000)
    await press(another, 5_000, [1])
    expect(another.current.group).toBeNull()
    expect(new Set(vi.mocked(actions.createTransaction).mock.calls.map(([, key]) => key)).size).toBe(1)
    act(() => another.current.open(of))
    expect(another.current.unanswered).toBeNull()
    act(() => another.current.cancel())
  })

  it('is let go when the person leaves it: the next payment for the claim is another', async () => {
    const { actions, of, sheet, press } = claim(14, { create: [lost(), row] })
    const result = sheet()
    act(() => result.current.open(of))
    await press(result, 5_000, [1])
    act(() => result.current.leave())
    expect(result.current.group).toBeNull()
    act(() => result.current.open(of))
    expect(result.current.unanswered).toBeNull()
    await press(result, 4_000, [1])
    const [first, second] = vi.mocked(actions.createTransaction).mock.calls
    expect(second![0].amountCents).toBe(4_000)
    expect(second![1]).not.toBe(first![1])
  })

  it('leaves the sheet of another claim alone when its answer comes late', async () => {
    let answer = (_: never) => undefined as void
    const actions = makeActions({ createTransaction: vi.fn(() => new Promise<never>((resolve) => (answer = resolve))) })
    const { result } = renderHook(() => useReimbursement(actions))
    const at = (id: number): FlagGroup => ({ ...group, flag: makeFlag({ id, name: 'Work travel' }) })
    act(() => result.current.open(at(15)))
    act(() => result.current.record(payment, [1]))
    act(() => result.current.cancel())
    const other = at(16)
    act(() => result.current.open(other))
    act(() => answer(row as never))
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.group).toBe(other)
    act(() => result.current.cancel())
  })
})
