/**
 * When a month is ready to count: every card statement of it marked (paid, or settled for a credit) or with nothing to
 * settle. A credit is not money owed, but until it is settled expected cash leaves its refund out, so counting then
 * would show it as drift; and it never stands in for another card's amount due.
 */
import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import type { Account, AccountStatement, Transaction } from '../types'
import { monthCloseStatus } from './cashClose'
import { computeCashReconciliation } from './cashReconciliation'
import { defaultExpenseSettings } from './defaults'
import { deriveTransactions } from './status'

const ACCOUNTS: Account[] = [
  { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Iberia Icon', kind: 'credit', settlement: 'deferred', active: true },
  { id: 3, name: 'Nimbus Visa', kind: 'credit', settlement: 'deferred', active: true },
  { id: 4, name: 'Old Card', kind: 'credit', settlement: 'deferred', active: false },
]

let id = 0
const row = (
  accountId: number,
  amountCents: number,
  type: Transaction['type'] = 'expense',
) => makeTransaction({ id: ++id, accountId, budgetMonth: '2026-06', date: '2026-06-10', amountCents, type })

const DUE_100 = [row(2, 10_000)]
const DUE_290 = [row(2, 29_050)]
const ZERO = [row(2, 5_000), row(2, 5_000, 'refund')]
const CREDIT = [row(3, 18_950), row(3, 48_000, 'refund')]
const ARCHIVED_DUE = [row(4, 3_000)]
const marked = (accountId: number): AccountStatement => ({
  accountId,
  yearMonth: '2026-06',
  paid: true,
  paidOn: '2026-07-03',
})

function june(
  stored: Transaction[],
  statements: AccountStatement[] = [],
  actualCashCents?: number,
) {
  const transactions = deriveTransactions(stored, ACCOUNTS, statements)
  const cash = actualCashCents === undefined ? [] : [{ yearMonth: '2026-06', actualCashCents }]
  const rows = computeCashReconciliation(transactions, ACCOUNTS, defaultExpenseSettings(), cash)
  return rows.find((r) => r.month === '2026-06')!
}

describe('the month-close check, card by card', () => {
  it.each([
    ['one card due', 'waiting', DUE_100, []],
    ['one card paid', 'ready', DUE_100, [marked(2)]],
    ['one card at zero, unmarked', 'ready', ZERO, []],
    ['a credit alone, unsettled', 'waiting', CREDIT, []],
    ['a credit alone, settled', 'ready', CREDIT, [marked(3)]],
    ['a card due beside an unsettled credit', 'waiting', [...DUE_100, ...CREDIT], []],
    ['a card due beside a settled credit', 'waiting', [...DUE_100, ...CREDIT], [marked(3)]],
    ['a card paid beside an unsettled credit', 'waiting', [...DUE_100, ...CREDIT], [marked(2)]],
    ['a card paid beside a settled credit', 'ready', [...DUE_100, ...CREDIT], [marked(2), marked(3)]],
    ['a card due by exactly the credit beside it, both unmarked', 'waiting', [...DUE_290, ...CREDIT], []],
    ['a card at zero beside a settled credit', 'ready', [...ZERO, ...CREDIT], [marked(3)]],
    ['an archived card due beside a paid one', 'waiting', [...DUE_100, ...ARCHIVED_DUE], [marked(2)]],
    ['an archived card paid beside a paid one', 'ready', [...DUE_100, ...ARCHIVED_DUE], [marked(2), marked(4)]],
  ] as const)('%s reads %s', (_case, status, stored, statements) => {
    expect(monthCloseStatus(june([...stored], [...statements]))).toBe(status)
  })

  it('reads a month with no card spending as ready', () => {
    expect(monthCloseStatus(june([makeTransaction({ id: 99, accountId: 1, budgetMonth: '2026-06' })]))).toBe('ready')
  })
})

describe('the reconciled tick, once cash is entered', () => {
  it('is not given while a card is due, even when a credit beside it sums the unpaid total to zero', () => {
    expect(june([...DUE_290, ...CREDIT], [], 100_000).reconciled).toBe(false)
  })

  it('is given once every statement is paid or settled', () => {
    expect(june([...DUE_290, ...CREDIT], [marked(2), marked(3)], 100_000).reconciled).toBe(true)
  })

  it('is given beside a card at zero left unmarked', () => {
    expect(june([...ZERO], [], 100_000).reconciled).toBe(true)
  })
})
