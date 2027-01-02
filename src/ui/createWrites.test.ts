import { describe, expect, it, vi } from 'vitest'
import { MaybeSavedError } from '../data/addOnce'
import { ApiError } from '../data/apiClient'
import type { ExpenseDataSource, NewTransaction } from '../data/dataSource'
import type { InstallmentPlan } from '../types'
import { makeTransaction } from '../testing/factories'
import { syntheticLedger } from '../testing/syntheticLedger'
import type { ApplyPatch } from './bulkWrite'
import { createWrites } from './createWrites'

const input: NewTransaction = {
  date: '2026-03-02',
  budgetMonth: '2026-03',
  description: 'Coffee',
  accountId: 3,
  categoryId: 4,
  type: 'expense',
  amountCents: 1250,
  cancelled: false,
}

function writes(source: Partial<ExpenseDataSource>) {
  const shown = { dataset: syntheticLedger({ months: 2, perMonth: 3, seed: 1 }) }
  const readAgain = vi.fn()
  const reached: unknown[] = []
  const apply: ApplyPatch = (
    patch,
    reach,
  ) => {
    shown.dataset = patch(shown.dataset)
    reached.push(reach)
  }
  const actions = createWrites({ canWrite: true, ...source }, apply, readAgain)
  const listed = (id: number) => shown.dataset.transactions.filter((t) => t.id === id)
  return { actions, readAgain, listed, shown, reached }
}

describe('adding rows', () => {
  it('lists a row once when a read had already found it', async () => {
    const saved = makeTransaction({ id: 900, description: 'Coffee' })
    const { actions, listed } = writes({
      createTransaction: () => Promise.resolve(saved),
      createTransactions: () => Promise.resolve([{ ...saved, description: 'As answered last' }]),
    })
    await actions.createTransaction(input)
    await actions.createTransactions([input])
    expect(listed(900)).toMatchObject([{ description: 'As answered last' }])
  })

  it.each([
    ['may have been saved', new MaybeSavedError(new TypeError('Failed to fetch')), 1],
    ['was refused', new ApiError('No room', 409), 0],
  ])('reads again after an add that %s, or not', async (_, error, reads) => {
    const { actions, readAgain } = writes({
      createTransaction: () => Promise.reject(error),
      createTransactions: () => Promise.reject(error),
    })
    await expect(actions.createTransaction(input)).rejects.toBe(error)
    expect(readAgain).toHaveBeenCalledTimes(reads)
    await expect(actions.createTransactions([input])).rejects.toBe(error)
    expect(readAgain).toHaveBeenCalledTimes(reads * 2)
  })
  const plan: InstallmentPlan = {
    id: 901,
    description: 'Coffee',
    totalCount: 6,
    amountCents: 500,
    accountId: 3,
    categoryId: 4,
    type: 'expense',
    anchorBudgetMonth: '2026-03',
    startInstallmentIndex: 1,
    active: true,
  }
  describe('a new payment with its plan', () => {
    const asked = { payment: input, plan }

    it.each<[string, InstallmentPlan | null, InstallmentPlan[]]>([
      ['its plan', plan, [plan]],
      ['none, when it was taken off since', null, []],
    ])('shows the payment once, however often it is answered, with %s', async (_what, answered, plans) => {
      const transaction = makeTransaction({ id: 900, description: 'Coffee' })
      const createTransactionWithPlan = vi.fn().mockResolvedValue({ transaction, plan: answered })
      const { actions, listed, shown } = writes({ createTransactionWithPlan })
      for (let i = 0; i < 2; i += 1) await actions.createTransactionWithPlan(asked, 'key-of-this-press')
      expect(createTransactionWithPlan).toHaveBeenLastCalledWith(asked, 'key-of-this-press')
      expect(listed(900)).toEqual([transaction])
      expect(shown.dataset.installmentPlans.filter((p) => p.id === 901)).toEqual(plans)
    })

    it.each([
      ['may have been saved', new MaybeSavedError(new TypeError('Failed to fetch')), 1],
      ['was refused', new ApiError('No room', 409), 0],
    ])('is read again when it %s, or not', async (_, error, reads) => {
      const { actions, readAgain } = writes({ createTransactionWithPlan: () => Promise.reject(error) })
      await expect(actions.createTransactionWithPlan(asked)).rejects.toBe(error)
      expect(readAgain).toHaveBeenCalledTimes(reads)
    })
  })

  describe('a plan for a saved payment', () => {
    const asked = { payment: { amountCents: 501 }, plan, seenPlanId: null }

    it('shows both, each once, however often it is answered, and names the row it changed', async () => {
      const addPlanToTransaction = vi.fn()
      const { actions, listed, shown, reached } = writes({ addPlanToTransaction })
      const row = shown.dataset.transactions[0]!
      const transaction = { ...row, amountCents: 501, planId: 901, installmentIndex: 1 }
      addPlanToTransaction.mockResolvedValue({ plan, transaction })
      for (let i = 0; i < 2; i += 1) await actions.addPlanToTransaction(row.id, asked, 'key-of-this-press')
      expect(addPlanToTransaction).toHaveBeenLastCalledWith(row.id, asked, 'key-of-this-press')
      expect(listed(row.id)).toEqual([transaction])
      expect(shown.dataset.installmentPlans.filter((p) => p.id === 901)).toEqual([plan])
      expect(reached.at(-1)).toEqual({ ids: [row.id], patch: { amountCents: 501, planId: 901 } })
    })

    it.each([
      ['may have been saved', new MaybeSavedError(new TypeError('Failed to fetch')), 1],
      ['is on another plan by now', new ApiError('The ledger changed', 409), 1],
      ['was refused', new ApiError('Invalid', 400), 0],
    ])('is read again when it %s, or not', async (_, error, reads) => {
      const { actions, readAgain } = writes({ addPlanToTransaction: () => Promise.reject(error) })
      await expect(actions.addPlanToTransaction(1, asked)).rejects.toBe(error)
      expect(readAgain).toHaveBeenCalledTimes(reads)
    })
  })
})
