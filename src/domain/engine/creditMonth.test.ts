/**
 * A card month whose refunds are larger than its spending, through every reading of cash, before and after it is
 * marked. Marking it (settling it, in the app's words) is the same mark paying a statement is, so these figures are the
 * ones a credit month marked paid has always had. The month-close check waits on each card on its own, a credit included.
 */
import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import type { Account, AccountStatement } from '../types'
import { monthCloseStatus } from './cashClose'
import { computeCashReconciliation } from './cashReconciliation'
import { defaultExpenseSettings } from './defaults'
import { deriveTransactions } from './status'

const ACCOUNTS: Account[] = [
  { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Iberia Icon', kind: 'credit', settlement: 'deferred', active: true },
  { id: 3, name: 'Nimbus Visa', kind: 'credit', settlement: 'deferred', active: true },
]

/** June: Iberia owes 100 €; Nimbus spent 189,50 € and got 480 € back, a credit of 290,50 €. May and July owe. */
const STORED = [
  makeTransaction({ id: 1, accountId: 2, budgetMonth: '2026-05', date: '2026-05-10', amountCents: 12_000 }),
  makeTransaction({ id: 2, accountId: 2, budgetMonth: '2026-06', date: '2026-06-10', amountCents: 10_000 }),
  makeTransaction({ id: 3, accountId: 3, budgetMonth: '2026-06', date: '2026-06-11', amountCents: 18_950 }),
  makeTransaction({
    id: 4,
    accountId: 3,
    budgetMonth: '2026-06',
    date: '2026-06-12',
    amountCents: 48_000,
    type: 'refund',
  }),
  makeTransaction({ id: 5, accountId: 2, budgetMonth: '2026-07', date: '2026-07-10', amountCents: 8_000 }),
]

const SETTLED: AccountStatement = { accountId: 3, yearMonth: '2026-06', paid: true, paidOn: '2026-07-03' }

function readings(statements: AccountStatement[]) {
  const settings = { ...defaultExpenseSettings(), openingCashCents: 100_000 }
  const transactions = deriveTransactions(STORED, ACCOUNTS, statements)
  const rows = computeCashReconciliation(transactions, ACCOUNTS, settings, [])
  const june = rows.find((r) => r.month === '2026-06')!
  return {
    creditRows: transactions.filter((t) => t.accountId === 3).map((t) => t.status),
    nimbus: june.cardCharges.get(3),
    expectedCash: rows.map((r) => [r.month, r.expectedCashCents]),
    unpaid: june.unpaidLiabilityCents,
    close: monthCloseStatus(june),
  }
}

describe('a credit month, unmarked and then settled, read as main reads it', () => {
  it('leaves an unmarked credit out of cash, its rows forecast, signed under Unpaid, and the month waiting', () => {
    expect(readings([])).toEqual({
      creditRows: ['forecast', 'forecast'],
      nimbus: { chargeCents: -29_050, paid: false },
      expectedCash: [
        ['2026-05', 100_000],
        ['2026-06', 100_000],
        ['2026-07', 100_000],
      ],
      // The unpaid total still nets Iberia's 100 € against the credit, but the month waits for both cards.
      unpaid: -19_050,
      close: 'waiting',
    })
  })

  it('counts a settled credit in cash from its month on, posts its rows, and leaves Iberia alone waiting', () => {
    expect(readings([SETTLED])).toEqual({
      creditRows: ['posted', 'posted'],
      nimbus: { chargeCents: -29_050, paid: true },
      expectedCash: [
        ['2026-05', 100_000],
        ['2026-06', 129_050],
        ['2026-07', 129_050],
      ],
      unpaid: 10_000,
      close: 'waiting',
    })
  })
})
