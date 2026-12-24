import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ExpenseDataset } from '../types'
import { defaultExpenseSettings } from '../engine'
import { allGroupsGranted } from '../domain/accessGroups'
import { type AppSource, appSource } from '../testing/appSource'
import { ExpensesApp } from './ExpensesApp'

const dataset: ExpenseDataset = {
  flags: [],
  labels: [],
  attachments: [],
  categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
  accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
  transactions: [],
  accountStatements: [],
  cashActuals: [],
  goalScenarios: [],
  installmentPlans: [],
  wealthAccounts: [],
  wealthCheckins: [],
  settings: defaultExpenseSettings(),
}

/** A ledger whose first read, the one the app waits for, answers only when `release` is called. */
function heldSource(): { source: AppSource; release: () => void } {
  const source = appSource(dataset, {})
  const read = source.readReferencePart.bind(source)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  source.readReferencePart = () => held.then(read)
  return { source, release }
}

beforeEach(() => localStorage.clear())

// One render for all three: a part, once drawn, stays loaded for the rest of the file, which would let a later test
// pass without the prefetch it is about.
describe('ExpensesApp parts kept out of the start-up bundle', () => {
  it('draws each on the press that opens it, with no empty frame, because its chunk was asked for once the app was up', async () => {
    const { source, release } = heldSource()
    render(<ExpensesApp source={source} hubGrants={allGroupsGranted()} />)
    release()
    await screen.findAllByRole('button', { name: 'Transactions' })
    // The chunks come from the service worker's cache a moment after the first screen is up.
    await Promise.all([
      import('./tabs/TransactionsTab'),
      import('./tabs/SettingsTab'),
      import('./components/TransactionModal'),
    ])
    await act(() => Promise.resolve())

    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
    expect(screen.getByRole('tablist', { name: 'Settings section' })).toBeInTheDocument()

    // From Transactions, since Settings has no add button.
    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]!)
    expect(screen.getByPlaceholderText('Search description, notes or amount…')).toBeInTheDocument()

    fireEvent.click(screen.getAllByLabelText('Add transaction')[0]!)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
