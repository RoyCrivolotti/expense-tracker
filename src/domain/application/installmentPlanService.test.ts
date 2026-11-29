import { describe, expect, it } from 'vitest'
import {
  MAX_INSTALLMENT_COUNT,
  createPlan,
  patchPlan,
  removePlan,
  validateDueDay,
  validatePlanInput,
} from './installmentPlanService'
import { ValidationError } from './validationError'
import { inMemoryExpenseRepository } from '#src/testing/inMemoryExpenseRepository.ts'
import type { NewInstallmentPlan } from '../data/dataSource'

const validPlan: NewInstallmentPlan = {
  description: 'Iphone, Cetelam',
  totalCount: 24,
  amountCents: 5783,
  accountId: 1,
  categoryId: 2,
  type: 'expense',
  anchorBudgetMonth: '2026-01',
  startInstallmentIndex: 14,
  active: true,
}

function repoWithDefs() {
  return inMemoryExpenseRepository(
    {
      accounts: [{ id: 1, name: 'Cetelam', kind: 'credit', settlement: 'deferred', active: true }],
      categories: [{ id: 2, name: 'Tech', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    },
    'owner@example.com',
  )
}

describe('validatePlanInput', () => {
  it('accepts a well-formed plan', () => {
    expect(validatePlanInput(validPlan).description).toBe('Iphone, Cetelam')
  })

  it('rejects missing description', () => {
    expect(() => validatePlanInput({ ...validPlan, description: '  ' })).toThrow('Description')
  })

  it('accepts the largest count and rejects one more, on create and on edit', async () => {
    expect(validatePlanInput({ ...validPlan, totalCount: MAX_INSTALLMENT_COUNT }).totalCount).toBe(
      MAX_INSTALLMENT_COUNT,
    )
    expect(() => validatePlanInput({ ...validPlan, totalCount: MAX_INSTALLMENT_COUNT + 1 })).toThrow(
      `totalCount must be ${MAX_INSTALLMENT_COUNT} or fewer`,
    )
    expect(() => validatePlanInput({ ...validPlan, totalCount: 1e9 })).toThrow('or fewer')
    const repo = repoWithDefs()
    const plan = await createPlan(repo, 'owner@example.com', validPlan)
    await expect(
      patchPlan(repo, 'owner@example.com', plan.id, { totalCount: MAX_INSTALLMENT_COUNT + 1 }),
    ).rejects.toThrow('or fewer')
  })

  it('rejects non-positive totalCount and amount', () => {
    expect(() => validatePlanInput({ ...validPlan, totalCount: 0 })).toThrow('totalCount')
    expect(() => validatePlanInput({ ...validPlan, amountCents: 0 })).toThrow('amountCents')
  })

  it('rejects a start index outside 1..totalCount', () => {
    expect(() => validatePlanInput({ ...validPlan, startInstallmentIndex: 25 })).toThrow('startInstallmentIndex')
  })

  it('rejects a malformed anchor month', () => {
    expect(() => validatePlanInput({ ...validPlan, anchorBudgetMonth: '2026/01' })).toThrow('anchorBudgetMonth')
  })
})

describe('installment plan lifecycle', () => {
  it('creates, patches, and removes a plan', async () => {
    const repo = repoWithDefs()
    const plan = await createPlan(repo, 'owner@example.com', validPlan)
    expect(plan.id).toBeGreaterThan(0)

    const updated = await patchPlan(repo, 'owner@example.com', plan.id, { active: false })
    expect(updated.active).toBe(false)

    await removePlan(repo, 'owner@example.com', plan.id)
    const dataset = await repo.loadDataset('owner@example.com')
    expect(dataset.installmentPlans).toHaveLength(0)
  })

  it('holds an edit to the same numeric rules as a creation', async () => {
    // Editing used to check only dueDayOfMonth, so a plan created with a positive
    // amount over a whole number of installments could be edited to neither.
    const repo = repoWithDefs()
    const owner = 'owner@example.com'
    const plan = await createPlan(repo, owner, validPlan)

    await expect(patchPlan(repo, owner, plan.id, { totalCount: 0 })).rejects.toThrow(
      'totalCount must be a positive integer',
    )
    await expect(patchPlan(repo, owner, plan.id, { totalCount: 2.5 })).rejects.toThrow(
      'totalCount must be a positive integer',
    )
    await expect(patchPlan(repo, owner, plan.id, { amountCents: -500 })).rejects.toThrow(
      'amountCents must be greater than zero',
    )
    await expect(patchPlan(repo, owner, plan.id, { startInstallmentIndex: 0 })).rejects.toThrow(
      'startInstallmentIndex must be between 1 and totalCount',
    )
    await expect(patchPlan(repo, owner, plan.id, { totalCount: 6, startInstallmentIndex: 9 })).rejects.toThrow(
      'startInstallmentIndex must be between 1 and totalCount',
    )
  })

  it('still accepts a legitimate numeric edit', async () => {
    const repo = repoWithDefs()
    const owner = 'owner@example.com'
    const plan = await createPlan(repo, owner, validPlan)

    const updated = await patchPlan(repo, owner, plan.id, {
      totalCount: 12,
      startInstallmentIndex: 3,
      amountCents: 9_900,
    })

    expect(updated.totalCount).toBe(12)
    expect(updated.startInstallmentIndex).toBe(3)
    expect(updated.amountCents).toBe(9_900)
  })

  it('rejects an empty patch', async () => {
    const repo = repoWithDefs()
    const plan = await createPlan(repo, 'owner@example.com', validPlan)
    await expect(patchPlan(repo, 'owner@example.com', plan.id, {})).rejects.toThrow('Empty patch')
  })

  it('unlinks transactions instead of leaving a dangling plan_id when a plan is deleted', async () => {
    const repo = repoWithDefs()
    const plan = await createPlan(repo, 'owner@example.com', validPlan)
    const linked = await repo.insertTransaction('owner@example.com', {
      date: '2026-01-15',
      budgetMonth: '2026-01',
      description: plan.description,
      accountId: 1,
      categoryId: 2,
      type: 'expense',
      amountCents: 5783,
      cancelled: false,
      planId: plan.id,
    })

    await removePlan(repo, 'owner@example.com', plan.id)

    const dataset = await repo.loadDataset('owner@example.com')
    const survivor = dataset.transactions.find((t) => t.id === linked.id)
    expect(survivor).toBeDefined()
    expect(survivor?.planId).toBeUndefined()
    expect(survivor?.installmentIndex).toBeUndefined()
  })

  it('server-assigns installment index and blocks duplicates on insert', async () => {
    const repo = repoWithDefs()
    const plan = await createPlan(repo, 'owner@example.com', validPlan)
    const base = {
      date: '2026-01-15',
      budgetMonth: '2026-01',
      description: plan.description,
      accountId: 1,
      categoryId: 2,
      type: 'expense' as const,
      amountCents: 5783,
      cancelled: false,
      planId: plan.id,
    }
    const first = await repo.insertTransaction('owner@example.com', base)
    expect(first.installmentIndex).toBe(14)
    const second = await repo.insertTransaction('owner@example.com', {
      ...base,
      budgetMonth: '2026-02',
    })
    expect(second.installmentIndex).toBe(15)
    expect(() => repo.insertTransaction('owner@example.com', { ...base, installmentIndex: 14 })).toThrow(
      'already recorded',
    )
  })
})

describe('installment plan validation, as a client error', () => {
  it('refuses a due day outside the month', () => {
    expect(() => validateDueDay(32)).toThrow(ValidationError)
    expect(() => validateDueDay(0)).toThrow('dueDayOfMonth must be between 1 and 31')
    expect(() => validateDueDay(null)).not.toThrow()
  })

  it('refuses a plan with no account or category', () => {
    expect(() => validatePlanInput({ ...validPlan, accountId: 0 })).toThrow(ValidationError)
    expect(() => validatePlanInput({ ...validPlan, categoryId: 0 })).toThrow('accountId and categoryId are required')
  })
})
