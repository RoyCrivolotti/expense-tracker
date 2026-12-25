import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Account, Transaction } from '#src/types.ts'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { CashView } from './CashView'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  })
})

const accounts: Account[] = [
  { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Card', kind: 'credit', settlement: 'deferred', active: true },
]

let nextId = 1
function txn(partial: Partial<Transaction>): Transaction {
  return makeTransaction({ id: nextId++, ...partial })
}

function model(cashActuals: { yearMonth: string; actualCashCents: number }[] = []) {
  return buildExpenseModel(
    makeDataset({
      settings: { ...defaultExpenseSettings(), openingCashCents: 800_000, openingInvestmentCents: 100_000 },
      accounts,
      accountStatements: [
        { accountId: 2, yearMonth: '2026-01', paid: true },
        { accountId: 2, yearMonth: '2026-02', paid: false },
      ],
      cashActuals,
      transactions: [
        txn({ date: '2026-01-01', budgetMonth: '2026-01', type: 'income', amountCents: 300_000 }),
        txn({ date: '2026-01-05', budgetMonth: '2026-01', accountId: 2, amountCents: 20_000 }),
        txn({ date: '2026-01-10', budgetMonth: '2026-01', type: 'investment', amountCents: 40_000 }),
        txn({ date: '2026-02-01', budgetMonth: '2026-02', type: 'income', amountCents: 300_000 }),
        txn({ date: '2026-02-05', budgetMonth: '2026-02', accountId: 2, amountCents: 15_000, status: 'forecast' }),
      ],
    }),
  )
}

describe('CashView', () => {
  it('shows a dot per month and points the banner at the one ready to count', () => {
    render(<CashView model={model()} month="2026-02" openMonth="2026-03" />)
    expect(screen.getByRole('group', { name: 'Month close status' })).toBeInTheDocument()
    // February is selected (the header month) and waiting; January is ready.
    expect(screen.getByText(/January 2026 is ready to count/)).toBeInTheDocument()
    expect(screen.getByText(/card statement is still to pay or to settle/)).toBeInTheDocument()
  })

  it('never calls the month under way ready to count', () => {
    // January's statements are paid, but January IS the month under way.
    render(<CashView model={model()} month="2026-02" openMonth="2026-01" />)
    expect(screen.queryByText(/is ready to count/)).toBeNull()
  })

  it('walks the bridge for the month the banner selects, with the count input in place', () => {
    render(<CashView model={model()} month="2026-02" openMonth="2026-03" />)
    fireEvent.click(screen.getByText(/January 2026 is ready to count/))

    expect(screen.getByText('Opening cash')).toBeInTheDocument()
    expect(screen.getByText('Card statements paid')).toBeInTheDocument()
    expect(screen.getByText(/Count the cash you hold/)).toBeInTheDocument()
  })

  it('follows the header month picker even after a dot was tapped', () => {
    const { rerender } = render(<CashView model={model()} month="2026-02" openMonth="2026-03" />)
    // Tap over to January via the banner, then change the header month.
    fireEvent.click(screen.getByText(/January 2026 is ready to count/))
    expect(screen.getByText(/Count the cash you hold/)).toBeInTheDocument()
    rerender(<CashView model={model()} month="2026-02" openMonth="2026-03" />)
    // Same month: the tapped pick stays.
    expect(screen.getByText(/Count the cash you hold/)).toBeInTheDocument()
    rerender(<CashView model={model()} month="2026-01" openMonth="2026-03" />)
    expect(screen.getByText(/Count the cash you hold/)).toBeInTheDocument()
    rerender(<CashView model={model()} month="2026-02" openMonth="2026-03" />)
    // The header moved back to February, so the earlier January tap is forgotten.
    expect(screen.getByText(/card statement is still to pay or to settle/)).toBeInTheDocument()
  })

  it('labels the balances as cost and keeps the full table one fold away', () => {
    render(<CashView model={model()} month="2026-01" openMonth="2026-03" />)
    expect(screen.getByText('Invested, at cost')).toBeInTheDocument()
    expect(screen.getByText(/Goals tracks the market value/)).toBeInTheDocument()
    expect(screen.getByText('Full reconciliation table')).toBeInTheDocument()
    // The old "net worth" wording is gone from this view.
    expect(screen.queryByText(/net worth/i)).toBeNull()
  })

  it('tells a month that has not ended apart from one that is ready to count', () => {
    render(<CashView model={model()} month="2026-01" openMonth="2026-02" />)
    expect(screen.getByText(/Card statements are paid or settled\. Count the cash/)).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Feb: not ended yet'))
    expect(screen.getByText(/has not ended yet/)).toBeInTheDocument()
  })

  it('leaves months from before the first count alone and calls that count the starting point', () => {
    // February is the first month ever counted, with a gap that holds all of January.
    const counted = model([{ yearMonth: '2026-02', actualCashCents: 700_000 }])
    render(<CashView model={counted} month="2026-02" openMonth="2026-03" />)

    expect(screen.queryByText(/is ready to count/)).toBeNull()
    expect(screen.getByTitle('Jan: before counting began')).toHaveTextContent('–')
    expect(screen.getByTitle('Feb: counted')).toBeInTheDocument()
    expect(screen.getByText(/Starting point: this count sets the baseline/)).toBeInTheDocument()
    expect(screen.queryByText(/of it new this month/)).toBeNull()
    expect(screen.getByText(/Drift shows from the second count/)).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Jan: before counting began'))
    expect(screen.getByText(/nothing to reconcile here/)).toBeInTheDocument()
  })

  it('says so when there is no month to reconcile', () => {
    const empty = buildExpenseModel(makeDataset({ accounts, transactions: [], cashActuals: [] }))
    render(<CashView model={empty} month="2026-01" openMonth="2026-01" />)
    expect(screen.getByText('No months to reconcile yet.')).toBeInTheDocument()
  })
})

describe('CashView, a credit beside an amount due', () => {
  /** February: 100 € due on Card; Other spent 189,50 € and got 480 € back, unsettled. January is all paid. */
  function creditModel(settled: boolean) {
    // The model takes each row's status as stored: a statement's rows are posted once it is marked.
    const credit = settled ? 'posted' : 'forecast'
    const other: Account = { id: 3, name: 'Other', kind: 'credit', settlement: 'deferred', active: true }
    return buildExpenseModel(
      makeDataset({
        accounts: [...accounts, other],
        accountStatements: [
          { accountId: 2, yearMonth: '2026-01', paid: true, paidOn: '2026-02-01' },
          ...(settled ? [{ accountId: 3, yearMonth: '2026-02', paid: true, paidOn: '2026-03-01' }] : []),
        ],
        transactions: [
          txn({ date: '2026-01-05', budgetMonth: '2026-01', accountId: 2, amountCents: 20_000 }),
          txn({ date: '2026-02-05', budgetMonth: '2026-02', accountId: 2, amountCents: 10_000, status: 'forecast' }),
          txn({ date: '2026-02-06', budgetMonth: '2026-02', accountId: 3, amountCents: 18_950, status: credit }),
          txn({
            date: '2026-02-07',
            budgetMonth: '2026-02',
            accountId: 3,
            amountCents: 48_000,
            type: 'refund',
            status: credit,
          }),
        ],
      }),
    )
  }

  it('keeps the month waiting, and points the banner at the month before, whether or not the credit is settled', () => {
    for (const settled of [false, true]) {
      const { unmount } = render(<CashView model={creditModel(settled)} month="2026-02" openMonth="2026-03" />)
      expect(screen.getByText(/card statement is still to pay or to settle/)).toBeInTheDocument()
      expect(screen.getByText(/January 2026 is ready to count/)).toBeInTheDocument()
      expect(screen.getByTitle('Feb: waiting on a card statement')).toBeInTheDocument()
      unmount()
    }
  })
})
