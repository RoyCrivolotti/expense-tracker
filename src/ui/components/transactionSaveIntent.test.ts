import { describe, expect, it, vi } from 'vitest'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { ApiError } from '#src/data/apiClient.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { createTransactionWithIntent, updateTransactionWithIntent } from './transactionSaveIntent'

/** The key goes with the request: what it is, and that it stays the same, is for `press.test.ts`. */
const KEY = expect.any(String) as string

const input: NewTransaction = {
  date: '2026-01-15',
  budgetMonth: '2026-01',
  description: 'Iphone, Cetelam',
  accountId: 1,
  categoryId: 2,
  type: 'expense',
  amountCents: -5783,
  cancelled: false,
}

describe('createTransactionWithIntent', () => {
  it('creates a plan then links the transaction to it for a new plan intent', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction })

    await createTransactionWithIntent(actions, input, {
      kind: 'new',
      totalCount: 24,
      installmentIndex: 14,
    })

    expect(createInstallmentPlan).toHaveBeenCalledTimes(1)
    expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({ planId: 9, installmentIndex: 14 }), KEY)
  })

  it('rolls back the created plan when linking the transaction fails', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockRejectedValue(new ApiError('refused', 409))
    const deleteInstallmentPlan = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction, deleteInstallmentPlan })

    await expect(
      createTransactionWithIntent(actions, input, {
        kind: 'new',
        totalCount: 24,
        installmentIndex: 14,
      }),
    ).rejects.toThrow('refused')

    expect(deleteInstallmentPlan).toHaveBeenCalledWith(9)
  })

  it('does not swallow the original error if the rollback delete also fails', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockRejectedValue(new ApiError('refused', 409))
    const deleteInstallmentPlan = vi.fn().mockRejectedValue(new Error('delete also failed'))
    const actions = makeActions({ createInstallmentPlan, createTransaction, deleteInstallmentPlan })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      createTransactionWithIntent(actions, input, {
        kind: 'new',
        totalCount: 24,
        installmentIndex: 14,
      }),
    ).rejects.toThrow('refused')

    consoleError.mockRestore()
  })

  it('splits an evenly-divisible total across installments for both the plan and the transaction', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction })

    await createTransactionWithIntent(
      actions,
      { ...input, amountCents: -54369 },
      { kind: 'new', totalCount: 3, installmentIndex: 1, splitTotal: true },
    )

    expect(createInstallmentPlan).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 18123 }), KEY)
    expect(createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: -18123, planId: 9, installmentIndex: 1 }),
      KEY,
    )
  })

  /**
   * A plan stores one amountCents and installments.ts emits it for every installment,
   * so the only thing that matters is whether the whole schedule adds up to what was
   * entered. It previously did not: Math.round made 100.00 over 7 collect 100.03.
   */
  it.each([
    { totalCents: 1000, count: 3, firstCents: 334, restCents: 333 },
    { totalCents: 10000, count: 7, firstCents: 1432, restCents: 1428 },
    { totalCents: 5000, count: 6, firstCents: 835, restCents: 833 },
    { totalCents: 9999, count: 3, firstCents: 3333, restCents: 3333 },
  ])(
    'splits $totalCents over $count installments without inventing or losing a cent',
    async ({ totalCents, count, firstCents, restCents }) => {
      const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
      const createTransaction = vi.fn().mockResolvedValue(undefined)
      const actions = makeActions({ createInstallmentPlan, createTransaction })

      await createTransactionWithIntent(
        actions,
        { ...input, amountCents: totalCents },
        { kind: 'new', totalCount: count, installmentIndex: 1, splitTotal: true },
      )

      expect(createInstallmentPlan).toHaveBeenCalledWith(expect.objectContaining({ amountCents: restCents }), KEY)
      expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({ amountCents: firstCents }), KEY)
      // The property under test, stated directly: this installment plus the remaining
      // (count - 1) at the plan's stored amount must equal the entered total.
      expect(firstCents + restCents * (count - 1)).toBe(totalCents)
    },
  )

  it('leaves the remainder cents on the installment being recorded now', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction })

    await createTransactionWithIntent(
      actions,
      { ...input, amountCents: 1000 },
      { kind: 'new', totalCount: 3, installmentIndex: 1, splitTotal: true },
    )

    const planAmount = (createInstallmentPlan.mock.calls[0]?.[0] as { amountCents: number }).amountCents
    const txnAmount = (createTransaction.mock.calls[0]?.[0] as { amountCents: number }).amountCents
    expect(txnAmount - planAmount).toBe(1)
  })

  it('keeps the full amount per installment when splitTotal is not set', async () => {
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction })

    await createTransactionWithIntent(actions, input, {
      kind: 'new',
      totalCount: 24,
      installmentIndex: 14,
    })

    expect(createInstallmentPlan).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 5783 }), KEY)
    expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({ amountCents: -5783 }), KEY)
  })

  it('links to an existing plan without creating a new one', async () => {
    const createInstallmentPlan = vi.fn()
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createInstallmentPlan, createTransaction })

    await createTransactionWithIntent(actions, input, { kind: 'link', planId: 3, installmentIndex: 5 })

    expect(createInstallmentPlan).not.toHaveBeenCalled()
    expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({ planId: 3, installmentIndex: 5 }), KEY)
  })

  it('creates a plain transaction with no intent', async () => {
    const createTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ createTransaction })

    await createTransactionWithIntent(actions, input, undefined)

    expect(createTransaction).toHaveBeenCalledWith(input, KEY)
  })
})

describe('updateTransactionWithIntent', () => {
  interface NewPlan {
    amountCents: number
    asked: { totalCount: number; installmentIndex: number; splitTotal?: boolean; seenPlanId?: number }
    now: number
    each: number
    seenPlanId: number | null
  }
  it.each<[string, NewPlan]>([
    [
      'split over 1',
      {
        amountCents: 10_000,
        asked: { totalCount: 1, installmentIndex: 1, splitTotal: true },
        now: 10_000,
        each: 10_000,
        seenPlanId: null,
      },
    ],
    [
      'split over 2, evenly',
      {
        amountCents: 10_000,
        asked: { totalCount: 2, installmentIndex: 2, splitTotal: true },
        now: 5_000,
        each: 5_000,
        seenPlanId: null,
      },
    ],
    [
      'split over 3, with a cent over, from a plan it is on',
      {
        amountCents: 10_000,
        asked: { totalCount: 3, installmentIndex: 1, splitTotal: true, seenPlanId: 31 },
        now: 3_334,
        each: 3_333,
        seenPlanId: 31,
      },
    ],
    [
      'split over 12, with cents over',
      {
        amountCents: 9_999,
        asked: { totalCount: 12, installmentIndex: 4, splitTotal: true },
        now: 836,
        each: 833,
        seenPlanId: null,
      },
    ],
    [
      'money back, split over 7',
      {
        amountCents: -10_000,
        asked: { totalCount: 7, installmentIndex: 1, splitTotal: true },
        now: -1_432,
        each: 1_428,
        seenPlanId: null,
      },
    ],
    [
      'the whole amount each time, from a plan it is on',
      {
        amountCents: 5_000,
        asked: { totalCount: 6, installmentIndex: 2, splitTotal: false, seenPlanId: 32 },
        now: 5_000,
        each: 5_000,
        seenPlanId: 32,
      },
    ],
    [
      'the whole amount when nothing says to split it',
      {
        amountCents: 5_000,
        asked: { totalCount: 6, installmentIndex: 2 },
        now: 5_000,
        each: 5_000,
        seenPlanId: null,
      },
    ],
  ])('sends the edit and its new plan as one request and nothing else: %s', async (_of, row) => {
    const actions = makeActions()
    const sofa = { ...input, amountCents: row.amountCents }
    await updateTransactionWithIntent(actions, 42, sofa, { kind: 'new', ...row.asked })
    const plan = expect.objectContaining({
      amountCents: row.each,
      totalCount: row.asked.totalCount,
      startInstallmentIndex: row.asked.installmentIndex,
      anchorBudgetMonth: '2026-01',
      dueDayOfMonth: 15,
    }) as unknown
    const asked = { payment: { ...sofa, amountCents: row.now }, plan, seenPlanId: row.seenPlanId }
    expect(vi.mocked(actions.addPlanToTransaction).mock.calls).toEqual([[42, asked, KEY]])
    expect(actions.createInstallmentPlan).not.toHaveBeenCalled()
    expect(actions.updateTransaction).not.toHaveBeenCalled()
  })

  it('passes a refusal on and takes nothing back, since nothing was saved', async () => {
    const addPlanToTransaction = vi.fn().mockRejectedValue(new ApiError('conflict', 409))
    const actions = makeActions({ addPlanToTransaction })
    const intent = { kind: 'new', totalCount: 12, installmentIndex: 1 } as const
    await expect(updateTransactionWithIntent(actions, 42, input, intent)).rejects.toThrow('conflict')
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('unlinks a transaction from its plan', async () => {
    const updateTransaction = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({ updateTransaction })

    await updateTransactionWithIntent(actions, 42, input, { kind: 'unlink' })

    expect(updateTransaction).toHaveBeenCalledWith(42, expect.objectContaining({ planId: null }))
  })
})

describe('createTransactionWithIntent — the created row', () => {
  it('resolves with the stored transaction, so receipts can target its id', async () => {
    const created = makeTransaction({ id: 42 })
    const actions = makeActions({ createTransaction: vi.fn().mockResolvedValue(created) })

    await expect(createTransactionWithIntent(actions, input, undefined)).resolves.toBe(created)
  })

  it('resolves with the stored transaction on the link-to-existing-plan path', async () => {
    const created = makeTransaction({ id: 43 })
    const actions = makeActions({ createTransaction: vi.fn().mockResolvedValue(created) })

    await expect(
      createTransactionWithIntent(actions, input, {
        kind: 'link',
        planId: 3,
        installmentIndex: 2,
      }),
    ).resolves.toBe(created)
  })

  it('resolves with the stored transaction on the new-plan path', async () => {
    const created = makeTransaction({ id: 44 })
    const actions = makeActions({
      createInstallmentPlan: vi.fn().mockResolvedValue({ id: 9 }),
      createTransaction: vi.fn().mockResolvedValue(created),
    })

    await expect(
      createTransactionWithIntent(actions, input, {
        kind: 'new',
        totalCount: 12,
        installmentIndex: 1,
        splitTotal: false,
      }),
    ).resolves.toBe(created)
  })

  it('still rolls the orphaned plan back when linking fails', async () => {
    // Guards the `return await` in createPlanAndLink: returning the promise
    // unawaited settles it outside the try, so this cleanup would never run and
    // a failed link would leave a plan with no payments behind it.
    const deleteInstallmentPlan = vi.fn().mockResolvedValue(undefined)
    const actions = makeActions({
      createInstallmentPlan: vi.fn().mockResolvedValue({ id: 9 }),
      createTransaction: vi.fn().mockRejectedValue(new ApiError('link failed', 400)),
      deleteInstallmentPlan,
    })

    await expect(
      createTransactionWithIntent(actions, input, {
        kind: 'new',
        totalCount: 12,
        installmentIndex: 1,
        splitTotal: false,
      }),
    ).rejects.toThrow('link failed')
    expect(deleteInstallmentPlan).toHaveBeenCalledWith(9)
  })
})

describe('a new plan whose answers are lost', () => {
  const intent = { kind: 'new', totalCount: 24, installmentIndex: 14 } as const

  it('keeps the plan when its payment may have been saved, for the next press to find', async () => {
    const lost = new MaybeSavedError(new TypeError('Failed to fetch'))
    const actions = makeActions({ createTransaction: vi.fn().mockRejectedValue(lost) })
    await expect(createTransactionWithIntent(actions, { ...input }, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('sends the payment again to the same plan when the press before it got no answer', async () => {
    const sofa = { ...input }
    const createTransaction = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ id: 4 })
    const createInstallmentPlan = vi.fn().mockResolvedValue({ id: 9 })
    const actions = makeActions({ createInstallmentPlan, createTransaction })
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await createTransactionWithIntent(actions, sofa, intent)
    expect(createInstallmentPlan).toHaveBeenCalledTimes(1)
    expect(createTransaction.mock.calls[1]).toEqual(createTransaction.mock.calls[0])
    expect(createTransaction.mock.calls[0]).toEqual([
      expect.objectContaining({ planId: 9 }),
      (createInstallmentPlan.mock.calls[0] as unknown[])[1],
    ])
  })

  // The review's fourth case: both saved, and the next press turned away before the server looked the key up.
  it.each([401, 402, 403, 429])('keeps the plan when the press after that is turned away with %i', async (status) => {
    const sofa = { ...input }
    const actions = makeActions({
      createInstallmentPlan: vi.fn().mockResolvedValue({ id: 9 }),
      createTransaction: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new ApiError('Not now', status))
        .mockRejectedValueOnce(new ApiError('No room', 409)),
    })
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
    // A refusal that did look says that nothing was saved, so the plan has no payment.
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toThrow('No room')
    expect(actions.deleteInstallmentPlan).toHaveBeenCalledWith(9)
  })

  it('sends a plan for a saved payment again as it was, with its key', async () => {
    const sofa = { ...input }
    const addPlanToTransaction = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({})
    const actions = makeActions({ addPlanToTransaction })
    await expect(updateTransactionWithIntent(actions, 42, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await updateTransactionWithIntent(actions, 42, sofa, intent)
    expect(addPlanToTransaction.mock.calls[1]).toEqual(addPlanToTransaction.mock.calls[0])
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('creates nothing more when the plan itself got no answer', async () => {
    const lost = new MaybeSavedError(new TypeError('Failed to fetch'))
    const actions = makeActions({ createInstallmentPlan: vi.fn().mockRejectedValue(lost) })
    await expect(createTransactionWithIntent(actions, { ...input }, intent)).rejects.toBe(lost)
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })
})
