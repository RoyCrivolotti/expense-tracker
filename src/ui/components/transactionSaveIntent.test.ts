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

/** A form with a new plan, and what its payment and each later one come to. */
interface NewPlan {
  amountCents: number
  asked: { totalCount: number; installmentIndex: number; splitTotal?: boolean; seenPlanId?: number }
  now: number
  each: number
  seenPlanId: number | null
}
const NEW_PLANS: [string, NewPlan][] = [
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
]

describe('createTransactionWithIntent', () => {
  it.each(NEW_PLANS)('sends the payment and its new plan as one request and nothing else: %s', async (_of, row) => {
    const actions = makeActions()
    const sofa = { ...input, amountCents: row.amountCents }
    await createTransactionWithIntent(actions, sofa, { kind: 'new', ...row.asked })
    const plan = expect.objectContaining({
      description: sofa.description,
      amountCents: row.each,
      totalCount: row.asked.totalCount,
      startInstallmentIndex: row.asked.installmentIndex,
      anchorBudgetMonth: '2026-01',
      dueDayOfMonth: 15,
      active: true,
    }) as unknown
    const asked = { payment: { ...sofa, amountCents: row.now }, plan }
    expect(vi.mocked(actions.createTransactionWithPlan).mock.calls).toEqual([[asked, KEY]])
    expect(actions.createInstallmentPlan).not.toHaveBeenCalled()
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })

  // A plan keeps one amount for every installment, so this payment carries what does not divide.
  it.each([
    { totalCents: 1000, count: 3 },
    { totalCents: 10000, count: 7 },
    { totalCents: 5000, count: 6 },
    { totalCents: 9999, count: 3 },
    { totalCents: 9999, count: 12 },
  ])(
    'splits $totalCents over $count installments without inventing or losing a cent',
    async ({ totalCents, count }) => {
      const actions = makeActions()
      const whole = { ...input, amountCents: totalCents }
      await createTransactionWithIntent(actions, whole, {
        kind: 'new',
        totalCount: count,
        installmentIndex: 1,
        splitTotal: true,
      })
      const [{ payment, plan }] = vi.mocked(actions.createTransactionWithPlan).mock.calls[0]!
      expect(payment.amountCents + plan.amountCents * (count - 1)).toBe(totalCents)
    },
  )

  it('passes a refusal on and takes nothing back, since nothing was saved', async () => {
    const createTransactionWithPlan = vi.fn().mockRejectedValue(new ApiError('refused', 409))
    const actions = makeActions({ createTransactionWithPlan })
    const intent = { kind: 'new', totalCount: 24, installmentIndex: 14 } as const
    await expect(createTransactionWithIntent(actions, input, intent)).rejects.toThrow('refused')
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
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
  it.each(NEW_PLANS)('sends the edit and its new plan as one request and nothing else: %s', async (_of, row) => {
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
      createTransactionWithPlan: vi.fn().mockResolvedValue({ transaction: created, plan: null }),
    })
    const intent = { kind: 'new', totalCount: 12, installmentIndex: 1, splitTotal: false } as const
    await expect(createTransactionWithIntent(actions, input, intent)).resolves.toBe(created)
  })
})

describe('a new plan whose answers are lost', () => {
  const intent = { kind: 'new', totalCount: 24, installmentIndex: 14 } as const

  it('sends a payment and its plan again as they were, with their key', async () => {
    const sofa = { ...input }
    const createTransactionWithPlan = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ transaction: makeTransaction(), plan: null })
    const actions = makeActions({ createTransactionWithPlan })
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await createTransactionWithIntent(actions, sofa, intent)
    expect(createTransactionWithPlan.mock.calls[1]).toEqual(createTransactionWithPlan.mock.calls[0])
  })

  // Turned away before the server looked the key up, which tells nothing of the sending before it.
  it.each([401, 402, 403, 429])('keep the press when the next one is turned away with %i', async (status) => {
    const sofa = { ...input }
    const createTransactionWithPlan = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ApiError('Not now', status))
      .mockRejectedValueOnce(new ApiError('No room', 409))
    const actions = makeActions({ createTransactionWithPlan })
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toBeInstanceOf(MaybeSavedError)
    await expect(createTransactionWithIntent(actions, sofa, intent)).rejects.toThrow('No room')
    expect(new Set(createTransactionWithPlan.mock.calls.map((call: unknown[]) => call[1])).size).toBe(1)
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
})
