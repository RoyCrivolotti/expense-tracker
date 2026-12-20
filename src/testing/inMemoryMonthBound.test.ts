import { describe, expect, it } from 'vitest'
import { MAX_ROWS_PER_REQUEST } from '../domain/data/ledgerParts'
import { monthFullMessage, monthOverflowMessage } from '../domain/data/monthBound'
import type { NewTransaction } from '../domain/data/dataSource'
import { inMemoryExpenseRepository } from './inMemoryExpenseRepository'
import { makeTransaction } from './factories'
import { syntheticLedger } from './syntheticLedger'

const OWNER = 'owner@example.com'
const MARCH = '2027-03'
const APRIL = '2027-04'

/** A repository whose March holds `rows` rows, and an input for one more row in `month`. */
function withMarch(rows: number) {
  const reference = syntheticLedger({ months: 1, perMonth: 0, endMonth: '2026-01' })
  const accountId = reference.accounts[0]!.id
  const categoryId = reference.categories[0]!.id
  const transactions = Array.from({ length: rows }, (_, i) =>
    makeTransaction({ id: 100_000 + i, date: `${MARCH}-10`, budgetMonth: MARCH, accountId, categoryId }),
  )
  const repo = inMemoryExpenseRepository({ ...reference, transactions }, OWNER)
  const input = (month: string): NewTransaction => ({
    date: `${month}-20`,
    budgetMonth: month,
    description: 'Lunch',
    accountId,
    categoryId,
    type: 'expense',
    amountCents: 1_000,
    cancelled: false,
  })
  return { repo, input }
}

/** The double refuses some writes by throwing before it returns its promise, so both are caught here. */
async function failure(write: () => Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await write()
  } catch (error) {
    return error as { status: number; message: string }
  }
  throw new Error('the write was not refused')
}

describe('the in-memory repository writes as the D1 adapter does', () => {
  it('adds up to the bound and refuses the row after', async () => {
    const { repo, input } = withMarch(MAX_ROWS_PER_REQUEST - 1)
    await repo.insertTransaction(OWNER, input(MARCH))
    expect(await failure(() => repo.insertTransaction(OWNER, input(MARCH)))).toMatchObject({
      status: 409,
      message: monthFullMessage(MARCH),
    })
  })

  it('refuses an import that would pass the bound before it saves any of it', async () => {
    const { repo, input } = withMarch(MAX_ROWS_PER_REQUEST - 1)
    expect(
      await failure(() => repo.bulkInsertTransactions(OWNER, [input(APRIL), input(MARCH), input(MARCH)])),
    ).toMatchObject({
      status: 409,
      message: monthOverflowMessage(MARCH),
    })
    expect((await repo.loadDataset(OWNER)).transactions.filter((t) => t.budgetMonth === APRIL)).toHaveLength(0)
  })

  it('saves a request with a key once, and returns the same rows for it again', async () => {
    const { repo, input } = withMarch(0)
    const rows = [input(APRIL), input(MARCH)]
    const first = await repo.bulkInsertTransactions(OWNER, rows, 'a-key')
    expect(await repo.bulkInsertTransactions(OWNER, rows, 'a-key')).toEqual(first)
    expect((await repo.loadDataset(OWNER)).transactions).toHaveLength(2)
    await repo.bulkInsertTransactions(OWNER, rows, 'another-key')
    await repo.bulkInsertTransactions('other@example.com', [], 'a-key')
    expect((await repo.loadDataset(OWNER)).transactions).toHaveLength(4)
  })

  it('refuses a move into a full month, one row or many, and lets an edit in place through', async () => {
    const { repo, input } = withMarch(MAX_ROWS_PER_REQUEST)
    const april = await repo.insertTransaction(OWNER, input(APRIL))
    expect(await failure(() => repo.updateTransaction(OWNER, april.id, { budgetMonth: MARCH }))).toMatchObject({
      status: 409,
      message: monthFullMessage(MARCH),
    })
    expect(await failure(() => repo.bulkUpdateTransactions(OWNER, [april.id], { budgetMonth: MARCH }))).toMatchObject({
      status: 409,
      message: monthOverflowMessage(MARCH),
    })
    const inMarch = 100_000
    await expect(repo.updateTransaction(OWNER, inMarch, { budgetMonth: MARCH, amountCents: 5 })).resolves.toBeTruthy()
    await expect(repo.bulkUpdateTransactions(OWNER, [inMarch], { budgetMonth: MARCH })).resolves.toHaveLength(1)
  })
})
