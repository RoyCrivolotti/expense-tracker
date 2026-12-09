import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset } from '../types'
import { defaultExpenseSettings } from '../engine'
import { allGroupsGranted } from '../domain/accessGroups'
import { appSource } from '../testing/appSource'
import { ExpensesApp } from './ExpensesApp'

// The files of the parts kept out of the start-up bundle, made to fail or to wait. A failure reads as the browser's own.
const files = vi.hoisted(() => {
  let open = () => {}
  return {
    failing: new Set<string>(),
    gate: new Promise<void>((resolve) => (open = resolve)),
    open: () => open(),
  }
})
const fails = (name: string) => {
  if (files.failing.has(name)) throw new TypeError(`Failed to fetch dynamically imported module: ${name}`)
}
vi.mock('./tabs/TransactionsTab', async (importOriginal) => {
  fails('TransactionsTab')
  return importOriginal()
})
vi.mock('./tabs/SettingsTab', async (importOriginal) => {
  await files.gate
  return importOriginal()
})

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

const press = (name: string) => fireEvent.click(screen.getAllByRole('button', { name })[0]!)

beforeEach(() => localStorage.clear())

// One render: a part, once drawn, stays loaded for the rest of the file.
describe('ExpensesApp when a part kept out of the start-up bundle cannot be fetched', () => {
  it('says so with a Reload button, and says when one is still loading', async () => {
    files.failing.add('TransactionsTab')
    render(<ExpensesApp source={appSource(dataset, {})} hubGrants={allGroupsGranted()} />)
    await screen.findAllByRole('button', { name: 'Transactions' })

    press('Transactions')
    expect(await screen.findByText("Couldn't load this screen")).toBeInTheDocument()
    expect(screen.getByText('Check your connection, then reload or reopen the app.')).toBeInTheDocument()
    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } })
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledTimes(1)

    // A file still on its way when the tab is opened.
    press('Settings')
    expect(screen.getByText('Loading settings…')).toBeInTheDocument()
    await act(() => {
      files.open()
      return files.gate
    })
    expect(await screen.findByRole('tablist', { name: 'Settings section' })).toBeInTheDocument()
  })
})
