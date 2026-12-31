import { describe, expect, it, vi } from 'vitest'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { ApiError } from '#src/data/apiClient.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import {
  ReimbursementSettleError,
  buildSettlementPatch,
  recordReimbursement,
  reimbursementFailureCopy,
} from './recordReimbursement'

const payment: NewTransaction = {
  date: '2026-06-14',
  budgetMonth: '2026-06',
  description: 'Reimbursement — Work travel',
  accountId: 1,
  categoryId: 3,
  type: 'refund',
  amountCents: 12_000,
  cancelled: false,
}

describe('recordReimbursement', () => {
  it('stamps the rows it covered with the payment that cleared them', async () => {
    const created = makeTransaction({ id: 99, type: 'refund' })
    const actions = makeActions({ createTransaction: vi.fn().mockResolvedValue(created) })

    await recordReimbursement(actions, payment, [1, 2])

    expect(actions.createTransaction).toHaveBeenCalledWith(payment, expect.any(String))
    expect(actions.updateTransactions).toHaveBeenCalledWith([1, 2], { settledBy: 99, flagId: null })
  })

  it('creates the payment without a flag, so it cannot subtract twice', () => {
    // The rows it settles leave the Flagged card on their own. A flagged refund
    // would then net against what is left, reading as over-paid by its own
    // settlement.
    expect(payment).not.toHaveProperty('flagId')
  })

  it('deletes the payment again when stamping the rows is refused', async () => {
    // Otherwise a failed link leaves money in the books that reimburses nothing,
    // and the claim still showing as fully owed.
    const deleteTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
      deleteTransaction,
    })

    await expect(recordReimbursement(actions, payment, [1, 2])).rejects.toThrow('A line was deleted')
    expect(deleteTransaction).toHaveBeenCalledWith(99)
  })

  it('surfaces the original failure even when the rollback also fails', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
      deleteTransaction: vi.fn().mockRejectedValue(new Error('also down')),
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(recordReimbursement(actions, payment, [1, 2])).rejects.toThrow('A line was deleted')

    logged.mockRestore()
  })

  it('records a payment covering nothing without touching any row', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
    })

    await recordReimbursement(actions, payment, [])

    expect(actions.updateTransactions).not.toHaveBeenCalled()
  })
})

describe('ReimbursementSettleError', () => {
  it('reports a clean rollback when the compensating delete succeeds', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue({ id: 7 }),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
      deleteTransaction: vi.fn().mockResolvedValue(undefined),
    })

    const err = await recordReimbursement(actions, payment, [1]).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ReimbursementSettleError)
    expect((err as ReimbursementSettleError).rolledBack).toBe(true)
  })

  it('reports an unconfirmed rollback when the compensating delete also fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue({ id: 7 }),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
      deleteTransaction: vi.fn().mockRejectedValue(new Error('delete failed')),
    })

    const err = await recordReimbursement(actions, payment, [1]).catch((e: unknown) => e)

    expect((err as ReimbursementSettleError).rolledBack).toBe(false)
    // The original cause still surfaces — the subclass must not mask it.
    expect((err as Error).message).toBe('A line was deleted')
    consoleError.mockRestore()
  })

  it('carries the settle error status through, so 409 can be told apart', async () => {
    const conflict = new ApiError('Already settled', 409)
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue({ id: 7 }),
      updateTransactions: vi.fn().mockRejectedValue(conflict),
      deleteTransaction: vi.fn().mockResolvedValue(undefined),
    })

    const err = await recordReimbursement(actions, payment, [1]).catch((e: unknown) => e)

    expect((err as ReimbursementSettleError).status).toBe(409)
  })
})

describe('buildSettlementPatch', () => {
  it('links the rows to the payment and clears their flag', () => {
    expect(buildSettlementPatch(99)).toEqual({ settledBy: 99, flagId: null })
  })
})

describe('reimbursementFailureCopy', () => {
  it('never claims nothing was recorded when the rollback is unconfirmed', () => {
    const err = new ReimbursementSettleError(new Error('network down'), false)

    const copy = reimbursementFailureCopy(err)

    expect(copy).not.toMatch(/nothing was recorded/i)
    expect(copy).toMatch(/may still exist/i)
    expect(copy).toMatch(/Past reports/i)
  })

  it('does not tell the user to just try again on a conflict', () => {
    const conflict = new ReimbursementSettleError(Object.assign(new Error('Already settled'), { status: 409 }), true)

    const copy = reimbursementFailureCopy(conflict)

    // Retrying the same selection fails identically, so "try again" would be wrong.
    expect(copy).not.toMatch(/try again/i)
    expect(copy).toMatch(/refresh/i)
  })

  it('keeps the plain message when the rollback was clean', () => {
    const err = new ReimbursementSettleError(new Error('network down'), true)

    expect(reimbursementFailureCopy(err)).toBe('network down. Nothing was recorded. Try again.')
  })

  it('falls back for an error that never reached the settle step', () => {
    expect(reimbursementFailureCopy(new Error('offline'))).toBe('offline. Nothing was recorded. Try again.')
  })
})

describe('a reimbursement whose answer was lost', () => {
  it('marks nothing while the payment itself may or may not be saved', async () => {
    const lost = new MaybeSavedError(new TypeError('Failed to fetch'))
    const actions = makeActions({ createTransaction: vi.fn().mockRejectedValue(lost) })
    await expect(recordReimbursement(actions, payment, [1, 2])).rejects.toBe(lost)
    expect(actions.updateTransactions).not.toHaveBeenCalled()
  })

  it('keeps the payment when marking its lines got no answer, and the next press marks them', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([]),
    })
    await expect(recordReimbursement(actions, payment, [1, 2])).rejects.toBeInstanceOf(MaybeSavedError)
    expect(actions.deleteTransaction).not.toHaveBeenCalled()
    await recordReimbursement(actions, payment, [1, 2])
    expect(actions.updateTransactions).toHaveBeenCalledTimes(2)
    expect(actions.updateTransactions).toHaveBeenLastCalledWith([1, 2], { settledBy: 99, flagId: null })
  })

  // The refund is saved, its lines are marked or not, and the next press is turned away before the server looks.
  it('keeps the payment when the press after that is turned away', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValue(new ApiError('Slow down', 429)),
    })
    const input = { ...payment }
    for (let press = 0; press < 2; press += 1)
      await expect(recordReimbursement(actions, input, [1, 2])).rejects.toBeInstanceOf(MaybeSavedError)
    expect(actions.createTransaction).toHaveBeenCalledTimes(1)
    expect(actions.deleteTransaction).not.toHaveBeenCalled()
  })
})
