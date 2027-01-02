import { describe, expect, it } from 'vitest'
import type { NewInstallmentPlan, NewTransaction } from '../domain/data/dataSource'
import { SavedDifferentlyError } from '../domain/data/savedRequest'
import { inMemoryExpenseRepository } from './inMemoryExpenseRepository'
import { syntheticLedger } from './syntheticLedger'

const OWNER = 'owner@example.com'

function repository() {
  const reference = syntheticLedger({ months: 1, perMonth: 0, endMonth: '2026-01' })
  const link = {
    accountId: reference.accounts[0]!.id,
    categoryId: reference.categories[0]!.id,
    type: 'expense' as const,
  }
  const repo = inMemoryExpenseRepository(reference, OWNER)
  const row = (n: number): NewTransaction => ({
    ...link,
    date: `2027-03-0${n}`,
    budgetMonth: '2027-03',
    description: `Lunch ${n}`,
    amountCents: 1_000 + n,
    cancelled: false,
  })
  const plan: NewInstallmentPlan = {
    ...link,
    description: 'Laptop',
    totalCount: 6,
    amountCents: 9_900,
    anchorBudgetMonth: '2027-02',
    startInstallmentIndex: 1,
    active: true,
  }
  const saved = async () => (await repo.loadDataset(OWNER)).transactions.filter((t) => t.budgetMonth === '2027-03')
  return { repo, row, plan, saved }
}

describe('the in-memory repository saves a request with a key once, as the D1 adapter does', () => {
  it('one payment', async () => {
    const { repo, row, saved } = repository()
    const first = await repo.insertTransaction(OWNER, row(1), 'a-key')
    expect(await repo.insertTransaction(OWNER, row(1), 'a-key')).toEqual(first)
    expect(await repo.transactionsSavedUnder(OWNER, [row(1)], 'a-key')).toEqual([first])
    await expect(async () => repo.insertTransaction(OWNER, row(2), 'a-key')).rejects.toThrow(SavedDifferentlyError)
    await expect(async () => repo.transactionsSavedUnder(OWNER, [row(2)], 'a-key')).rejects.toThrow(
      SavedDifferentlyError,
    )
    expect(await saved()).toHaveLength(1)
    await repo.insertTransaction(OWNER, row(1), 'another-key')
    await repo.insertTransaction(OWNER, row(1))
    expect(await saved()).toHaveLength(3)
    await repo.deleteTransaction(OWNER, first.id)
    expect(await repo.transactionsSavedUnder(OWNER, [row(1)], 'a-key')).toBeNull()
  })

  it('several payments, and nobody else’s', async () => {
    const { repo, row, saved } = repository()
    const rows = [row(3), row(1), row(2)]
    const first = await repo.bulkInsertTransactions(OWNER, rows, 'a-key')
    expect(await repo.bulkInsertTransactions(OWNER, rows, 'a-key')).toEqual(first)
    await expect(async () => repo.bulkInsertTransactions(OWNER, rows.slice(1), 'a-key')).rejects.toThrow(
      SavedDifferentlyError,
    )
    expect(await repo.transactionsSavedUnder('other@example.com', rows, 'a-key')).toBeNull()
    expect(await saved()).toHaveLength(3)
  })

  it('a plan, whose key is not a payment’s', async () => {
    const { repo, row, plan } = repository()
    await repo.insertTransaction(OWNER, row(1), 'a-key')
    const before = (await repo.loadDataset(OWNER)).installmentPlans.length
    const first = await repo.createInstallmentPlan(OWNER, plan, 'a-key')
    expect(await repo.createInstallmentPlan(OWNER, plan, 'a-key')).toEqual(first)
    await expect(async () => repo.createInstallmentPlan(OWNER, { ...plan, totalCount: 7 }, 'a-key')).rejects.toThrow(
      SavedDifferentlyError,
    )
    expect((await repo.loadDataset(OWNER)).installmentPlans).toHaveLength(before + 1)
  })
  it('a plan for a saved payment, all of it or nothing', async () => {
    const { repo, row, plan, saved } = repository()
    const { id } = await repo.insertTransaction(OWNER, row(1))
    const plans = async () => (await repo.loadDataset(OWNER)).installmentPlans.length
    const before = await plans()
    const input = { payment: { amountCents: 9_901 }, plan, seenPlanId: null }
    const first = await repo.addPlanToTransaction(OWNER, id, input, 'a-key')
    expect(first.transaction).toMatchObject({ id, planId: first.plan.id, installmentIndex: 1, amountCents: 9_901 })
    expect(await repo.addPlanToTransaction(OWNER, id, input, 'a-key')).toEqual(first)
    const other = { ...input, payment: { amountCents: 1 } }
    await expect(repo.addPlanToTransaction(OWNER, id, other, 'a-key')).rejects.toThrow(SavedDifferentlyError)
    await expect(repo.addPlanToTransaction(OWNER, 987_654, input, 'another-key')).rejects.toThrow('not found')
    expect(await plans()).toBe(before + 1)
    expect(await saved()).toHaveLength(1)
    await expect(repo.addPlanToTransaction(OWNER, id, input)).rejects.toThrow('changed since you looked')
    const moved = await repo.addPlanToTransaction(OWNER, id, { ...input, seenPlanId: first.plan.id })
    expect(moved.plan.id).not.toBe(first.plan.id)
    await repo.deleteTransaction(OWNER, id)
    await expect(repo.addPlanToTransaction(OWNER, id, input, 'a-key')).rejects.toThrow('not found')
  })

  it('a new payment and its plan are there once per key, and neither when it is refused', async () => {
    const { repo, row, plan } = repository()
    const counts = async () => {
      const { installmentPlans, transactions } = await repo.loadDataset(OWNER)
      return [installmentPlans.length, transactions.length]
    }
    const [plans, rows] = (await counts()) as [number, number]
    const input = { payment: row(1), plan }
    const first = await repo.createTransactionWithPlan(OWNER, input, 'a-key')
    expect(first.transaction).toMatchObject({ planId: first.plan!.id, installmentIndex: 1 })
    expect(await repo.createTransactionWithPlan(OWNER, input, 'a-key')).toEqual(first)
    const other = { ...input, payment: row(2) }
    await expect(repo.createTransactionWithPlan(OWNER, other, 'a-key')).rejects.toThrow(SavedDifferentlyError)
    const wrong = { ...input, payment: { ...row(1), flagId: 987_654 } }
    await expect(repo.createTransactionWithPlan(OWNER, wrong, 'another-key')).rejects.toThrow('flagId')
    expect(await counts()).toEqual([plans + 1, rows + 1])
    await repo.createTransactionWithPlan(OWNER, input)
    expect(await counts()).toEqual([plans + 2, rows + 2])
    await repo.deleteInstallmentPlan(OWNER, first.plan!.id)
    expect(await repo.createTransactionWithPlan(OWNER, input, 'a-key')).toMatchObject({ plan: null })
  })
})
