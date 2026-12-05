import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset } from '../types'
import { defaultExpenseSettings } from '../engine'
import { allGroupsGranted } from '../domain/accessGroups'
import { type AppSource, appSource } from '../testing/appSource'
import { ExpensesApp } from './ExpensesApp'

// The setup box is a separate chunk, slower to arrive than nothing and quicker than the data.
vi.mock('./onboarding/OnboardingWizard', async (importOriginal) => {
  await new Promise((resolve) => setTimeout(resolve, 150))
  return importOriginal()
})

const empty: ExpenseDataset = {
  flags: [],
  labels: [],
  attachments: [],
  categories: [],
  accounts: [],
  transactions: [],
  accountStatements: [],
  cashActuals: [],
  goalScenarios: [],
  installmentPlans: [],
  wealthAccounts: [],
  wealthCheckins: [],
  settings: defaultExpenseSettings(),
}

/** A ledger whose first read, the one the app waits for, takes longer than the chunk. */
function slowSource(): AppSource {
  const source = appSource(empty, { createCategory: vi.fn(), createAccount: vi.fn(), updateSettings: vi.fn() })
  const read = source.readReferencePart.bind(source)
  source.readReferencePart = () => new Promise((resolve) => setTimeout(resolve, 500)).then(read)
  return source
}

beforeEach(() => localStorage.clear())

describe('ExpensesApp on a first run, with a setup chunk that takes a moment', () => {
  it('has the setup box up by the time the empty Dashboard is, because the chunk was asked for at start', async () => {
    render(<ExpensesApp source={slowSource()} hubGrants={allGroupsGranted()} />)
    await screen.findByText('Income')
    expect(screen.getByRole('dialog', { name: 'Welcome' })).toBeInTheDocument()
  })
})
