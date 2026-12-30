import { describe, expect, it, vi } from 'vitest'
import { MaybeSavedError } from '../data/addOnce'
import { ApiError } from '../data/apiClient'
import type { ExpenseDataSource, NewTransaction } from '../data/dataSource'
import { makeTransaction } from '../testing/factories'
import { syntheticLedger } from '../testing/syntheticLedger'
import type { ExpenseDataset } from '../types'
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
  const apply = (patch: (d: ExpenseDataset) => ExpenseDataset) => (shown.dataset = patch(shown.dataset))
  const actions = createWrites({ canWrite: true, ...source }, apply, readAgain)
  const listed = (id: number) => shown.dataset.transactions.filter((t) => t.id === id)
  return { actions, readAgain, listed }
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
})
