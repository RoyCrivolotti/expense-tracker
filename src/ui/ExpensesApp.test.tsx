import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ExpenseDataset } from '../types'
import { defaultExpenseSettings } from '../engine'
import { allGroupsGranted } from '../domain/accessGroups'
import { type AppSource, appSource } from '../testing/appSource'
import { makeScenario, makeWealthAccount } from '../testing/factories'
import { installFakeIndexedDb } from '../testing/fakeIndexedDb'
import { installFakeMatchMedia } from '../testing/fakeMatchMedia'
import { ExpensesApp } from './ExpensesApp'
import { setMotionDisabledForTests } from './hooks/motion'
import { ToastProvider } from './hooks/ToastProvider'
// The app loads Goals when it is first opened. Loaded here too, or the first test to open it spends most of its time limit
// reading the tab's code.
import './tabs/goals/GoalsTab'
import { NARROW_MQ } from './tabs/goals/useGoalsNarrow'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

function datasetWith(overrides: Partial<ExpenseDataset> = {}): ExpenseDataset {
  return {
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
    ...overrides,
  }
}

function sourceThatSucceeds(dataset: ExpenseDataset): AppSource {
  return appSource(dataset, {
    createCategory: vi
      .fn()
      .mockResolvedValue({ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }),
    createAccount: vi
      .fn()
      .mockResolvedValue({ id: 2, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }),
    updateSettings: vi.fn().mockResolvedValue(defaultExpenseSettings()),
  })
}

/** The app is up, which over a ledger read in parts is a moment after the first render, and setup did not open by itself. */
async function openedWithoutSetup() {
  await screen.findAllByRole('button', { name: 'Settings' })
  expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()
}

async function finishWizard(confirm: boolean) {
  fireEvent.click(await screen.findByText('Continue')) // money -> categories
  fireEvent.click(screen.getByText('Continue')) // categories -> accounts
  fireEvent.click(screen.getByText('Finish setup'))
  // Only a re-run asks first; a first run has nothing to protect.
  if (confirm) fireEvent.click(await screen.findByText('Apply'))
  await waitFor(() => expect(screen.queryByText('Apply these changes?')).toBeNull())
}

describe('ExpensesApp onboarding wiring', () => {
  it('a genuine first run (empty tenant) opens the wizard automatically, and finishing it opens "add a transaction"', async () => {
    const source = sourceThatSucceeds(datasetWith())
    render(<ExpensesApp source={source} hubGrants={allGroupsGranted()} />)

    await screen.findByRole('heading', { name: 'Welcome' })
    await finishWizard(false)

    await waitFor(() => expect(screen.getByText('New transaction')).toBeTruthy())
  })

  it('re-entry via Settings > Help > Run setup again does not open "add a transaction" on finish', async () => {
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
    })
    const source = sourceThatSucceeds(dataset)
    render(<ExpensesApp source={source} hubGrants={allGroupsGranted()} />)

    // Tenant already has categories/accounts, so the wizard should not auto-open.
    await openedWithoutSetup()

    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
    fireEvent.click(await screen.findByRole('tab', { name: 'Setup' }))
    fireEvent.click(await screen.findByText('Run setup again'))
    await screen.findByRole('heading', { name: 'Setup' })
    await finishWizard(true)

    expect(screen.queryByText('New transaction')).toBeNull()
  })

  it('Settings > Account tab shows the signed-in email', async () => {
    const source = sourceThatSucceeds(datasetWith())
    render(
      <ExpensesApp source={source} hubGrants={allGroupsGranted()} account="u1042" accountEmail="test@example.com" />,
    )

    fireEvent.click((await screen.findAllByRole('button', { name: 'Settings' }))[0]!)
    fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))
    await screen.findByText('test@example.com')
    expect(screen.queryByText('u1042')).toBeNull()
  })
})

describe('ExpensesApp settings kept for a person', () => {
  beforeEach(() => localStorage.clear())

  it('opens the setup for someone who has not skipped it, though another person on the browser did', async () => {
    localStorage.setItem('exp-onboarding-skipped:alice@example.com', '1')
    const alice = render(
      <ExpensesApp
        source={sourceThatSucceeds(datasetWith())}
        hubGrants={allGroupsGranted()}
        account="alice@example.com"
      />,
    )
    await screen.findAllByRole('button', { name: 'Settings' })
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()
    alice.unmount()

    render(
      <ExpensesApp
        source={sourceThatSucceeds(datasetWith())}
        hubGrants={allGroupsGranted()}
        account="bob@example.com"
      />,
    )
    expect(await screen.findByRole('heading', { name: 'Welcome' })).toBeInTheDocument()
  })

  it('remembers a skipped setup for the person who skipped it', async () => {
    render(
      <ExpensesApp
        source={sourceThatSucceeds(datasetWith())}
        hubGrants={allGroupsGranted()}
        account="alice@example.com"
      />,
    )

    fireEvent.click(await screen.findByText('Skip for now'))

    await waitFor(() => expect(localStorage.getItem('exp-onboarding-skipped:alice@example.com')).toBe('1'))
    expect(localStorage.getItem('exp-onboarding-skipped')).toBeNull()
  })

  it('lists in Settings the series the signed-in person stopped, and not another person’s', async () => {
    const stopped = (label: string) => JSON.stringify({ [`${label}|1|1|expense`]: { after: '2026-06-05', label } })
    localStorage.setItem('expense:stopped-recurring:alice@example.com', stopped('Alices gym'))
    localStorage.setItem('expense:stopped-recurring:bob@example.com', stopped('Bobs rent'))
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
    })

    render(
      <ExpensesApp source={sourceThatSucceeds(dataset)} hubGrants={allGroupsGranted()} account="alice@example.com" />,
    )
    fireEvent.click((await screen.findAllByRole('button', { name: 'Settings' }))[0]!)

    expect(await screen.findByText('Alices gym')).toBeInTheDocument()
    expect(screen.queryByText('Bobs rent')).toBeNull()
  })

  it('drops what an earlier build kept under keys that named no one, once it knows who is signed in', async () => {
    for (const key of ['expense:stopped-recurring', 'expense:dismissed-recurring', 'exp-onboarding-skipped'])
      localStorage.setItem(key, '1')
    localStorage.setItem('exp-theme', 'dark')

    render(
      <ExpensesApp
        source={sourceThatSucceeds(datasetWith())}
        hubGrants={allGroupsGranted()}
        account="alice@example.com"
      />,
    )

    await waitFor(() => expect(localStorage.getItem('expense:stopped-recurring')).toBeNull())
    expect(localStorage.getItem('expense:dismissed-recurring')).toBeNull()
    expect(localStorage.getItem('exp-onboarding-skipped')).toBeNull()
    expect(localStorage.getItem('exp-theme')).toBe('dark')
  })
})

describe('ExpensesApp saved copy', () => {
  it('keeps the ledger as the copy of the account it is signed in as, and shows it to no one else', async () => {
    const idb = installFakeIndexedDb()
    const copies = () => idb.stores.get('snapshots')
    try {
      const dataset = datasetWith({ settings: { ...defaultExpenseSettings(), openingCashCents: 4_242_000 } })
      const alice = render(
        <ExpensesApp source={sourceThatSucceeds(dataset)} hubGrants={allGroupsGranted()} account="alice@example.com" />,
      )
      await waitFor(() =>
        expect(copies()?.get('ledger:alice@example.com')).toMatchObject({ owner: 'alice@example.com' }),
      )
      alice.unmount()

      const failing = appSource(datasetWith(), { readReferencePart: () => Promise.reject(new Error('503')) })
      const refused = render(<ExpensesApp source={failing} hubGrants={allGroupsGranted()} account="bob@example.com" />)
      expect(await screen.findByRole('heading', { name: /Couldn.t load expense data/ })).toBeInTheDocument()
      expect(screen.queryByText('Recent activity')).toBeNull()
      refused.unmount()

      // A copy goes when the next person's ledger is saved, which a load that failed never gets to.
      render(
        <ExpensesApp
          source={sourceThatSucceeds(datasetWith())}
          hubGrants={allGroupsGranted()}
          account="bob@example.com"
        />,
      )

      await waitFor(() => expect(copies()?.get('ledger:bob@example.com')).toMatchObject({ owner: 'bob@example.com' }))
      expect(copies()?.has('ledger:alice@example.com')).toBe(false)
    } finally {
      idb.uninstall()
    }
  })
})

describe('ExpensesApp tab wiring', () => {
  it('sends the dashboard nudge to Goals with the check-in form open', async () => {
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
      goalScenarios: [makeScenario({ id: 1, isActive: true })],
      wealthAccounts: [makeWealthAccount({ id: 1, name: 'Broker' })],
    })
    render(<ExpensesApp source={sourceThatSucceeds(dataset)} hubGrants={allGroupsGranted()} />)
    await openedWithoutSetup()

    fireEvent.click(await screen.findByRole('button', { name: 'Log check-in' }))

    expect(await screen.findByRole('button', { name: 'Save check-in' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true')
  })

  it('asks before the rail or the bottom bar takes the user off Goals with an unsaved edit, and goes where they pressed on Leave', async () => {
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
      goalScenarios: [makeScenario({ id: 1, name: 'Path A', isActive: true })],
    })
    render(<ExpensesApp source={sourceThatSucceeds(dataset)} hubGrants={allGroupsGranted()} />)
    await openedWithoutSetup()
    // Both navs are in the page; the first is the rail, the last the bottom bar.
    const nav = (
      name: string,
      which: 'first' | 'last',
    ) => {
      const all = screen.getAllByRole('button', { name })
      return which === 'first' ? all[0]! : all[all.length - 1]!
    }
    fireEvent.click(nav('Goals', 'first'))
    const field = await screen.findByLabelText('Monthly investing', { exact: true }, { timeout: 15_000 })
    const saved = (field as HTMLInputElement).value
    fireEvent.change(field, { target: { value: '12345' } })
    fireEvent.blur(field)

    // Pressing the tab already open leaves nothing.
    fireEvent.click(nav('Goals', 'first'))
    expect(screen.queryByRole('alertdialog')).toBeNull()

    fireEvent.click(nav('Dashboard', 'first'))
    expect(screen.getByRole('alertdialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }))
    expect(screen.getByLabelText('Monthly investing', { exact: true })).not.toHaveValue(saved)

    fireEvent.click(nav('Settings', 'last'))
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(await screen.findByRole('tab', { name: 'Account' })).toBeInTheDocument()

    fireEvent.click(nav('Goals', 'first'))
    const again = await screen.findByLabelText('Monthly investing', { exact: true }, { timeout: 15_000 })
    expect((again as HTMLInputElement).value).toBe(saved)
  }, 30_000)

  it('opens the transactions tab with the dataset it was given', async () => {
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
      transactions: [
        {
          id: 1,
          date: '2026-07-15',
          budgetMonth: '2026-07',
          description: 'Mercadona',
          accountId: 1,
          categoryId: 1,
          type: 'expense',
          amountCents: 4200,
          cancelled: false,
          status: 'posted',
        },
      ],
    })
    render(<ExpensesApp source={sourceThatSucceeds(dataset)} hubGrants={allGroupsGranted()} />)

    fireEvent.click((await screen.findAllByRole('button', { name: 'Transactions' }))[0]!)

    expect(await screen.findByText('Mercadona')).toBeTruthy()
  })
})

describe('ExpensesApp Analytics handoffs', () => {
  const spend = (
    id: number,
    month: string,
    description: string,
    categoryId: number,
    amountCents: number,
  ) => ({
    id,
    date: `${month}-10`,
    budgetMonth: month,
    description,
    accountId: 1,
    categoryId,
    type: 'expense' as const,
    amountCents,
    cancelled: false,
    status: 'posted' as const,
  })
  const dataset = () =>
    datasetWith({
      categories: [
        { id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true },
        { id: 2, name: 'Dining', monthlyBudgetCents: 0, sortOrder: 1, active: true },
      ],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
      goalScenarios: [makeScenario({ id: 1, name: 'Path A', isActive: true })],
      transactions: [
        spend(1, '2026-05', 'Shop may', 1, 20000),
        spend(2, '2026-06', 'Shop june', 1, 24000),
        spend(3, '2026-07', 'Shop july', 1, 26000),
        spend(4, '2026-07', 'Dinner july', 2, 6000),
      ],
    })
  const nav = (name: string) => screen.getAllByRole('button', { name })[0]!

  it('opens Transactions on the month and filters a Spending row stands for', async () => {
    render(<ExpensesApp source={sourceThatSucceeds(dataset())} hubGrants={allGroupsGranted()} />)
    await openedWithoutSetup()

    fireEvent.click(nav('Analytics'))
    // Analytics is a lazy chunk, and CI can take longer than the default 5 s to load it.
    fireEvent.click(await screen.findByRole('tab', { name: 'Spending' }, { timeout: 15_000 }))
    fireEvent.click(await screen.findByRole('button', { name: /Groceries/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Open in Transactions' }))

    expect(await screen.findByText('Shop july')).toBeInTheDocument()
    expect(screen.queryByText('Dinner july')).toBeNull()
    expect(screen.queryByText('Shop june')).toBeNull()
  }, 20_000)

  it('opens Goals with the measured spend waiting as an unsaved edit', async () => {
    const data = dataset()
    // June a cent over, so the mean of the two closed months ends in half a cent and rounds.
    data.transactions[1] = spend(2, '2026-06', 'Shop june', 1, 24001)
    const wide = window.matchMedia
    const media = installFakeMatchMedia()
    onTestFinished(() => {
      Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: wide })
    })
    render(<ExpensesApp source={sourceThatSucceeds(data)} hubGrants={allGroupsGranted()} />)
    await openedWithoutSetup()

    fireEvent.click(nav('Analytics'))
    const press = await screen.findByRole('button', { name: /a year in Goals$/ }, { timeout: 15_000 })
    // July is the open month: May and June spent 200,00 and 240,01.
    expect(press).toHaveAccessibleName('Try 2.640,12 € a year in Goals')
    fireEvent.click(press)

    expect(await screen.findByLabelText('Unsaved changes', {}, { timeout: 15_000 })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Plan' })).toHaveAttribute('aria-selected', 'true')
    // The phone's layout, where every input of the plan is on the Scenarios view.
    act(() => media.change(NARROW_MQ, true))
    fireEvent.click(screen.getByRole('tab', { name: 'Scenarios' }))
    expect(screen.getByRole('textbox', { name: 'Annual spend at FI' })).toHaveValue('2.640,12')
  }, 40_000)
})

describe('ExpensesApp while selecting transactions', () => {
  const row = (
    id: number,
    month: string,
  ) => ({
    id,
    date: `${month}-10`,
    budgetMonth: month,
    description: `Row ${id}`,
    accountId: 1,
    categoryId: 1,
    type: 'expense' as const,
    amountCents: 1000,
    cancelled: false,
    status: 'posted' as const,
  })

  const withRows = (transactions: ExpenseDataset['transactions']) =>
    datasetWith({
      categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }],
      transactions,
    })

  // Two months of data, so "Previous month" is enabled on the latest one.
  function twoMonths() {
    return Object.assign(sourceThatSucceeds(withRows([row(1, '2026-06'), row(2, '2026-07')])), {
      deleteTransaction: vi.fn().mockResolvedValue(undefined),
      deleteTransactions: vi.fn().mockResolvedValue(0),
      updateTransactions: vi.fn().mockResolvedValue(0),
    })
  }

  async function openTransactions(source = twoMonths()) {
    render(
      <ToastProvider>
        <ExpensesApp source={source} hubGrants={allGroupsGranted()} />
      </ToastProvider>,
    )
    fireEvent.click((await screen.findAllByRole('button', { name: 'Transactions' }))[0]!)
    await screen.findByText('Row 2')
    return () => screen.getByRole('button', { name: 'Previous month' })
  }

  const locked = (el: HTMLElement) => el.getAttribute('aria-disabled') === 'true'

  it('opens the add sheet from the button and closes it from the sheet', async () => {
    await openTransactions()

    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
    expect(screen.getByRole('dialog', { name: 'New transaction' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'New transaction' })).not.toBeInTheDocument()
  })

  it('keeps the add sheet up for its exit after it is closed, then removes it', async () => {
    setMotionDisabledForTests(false)
    try {
      await openTransactions()
      fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
      const sheet = screen.getByRole('dialog', { name: 'New transaction' })

      fireEvent.click(screen.getByRole('button', { name: 'Close' }))

      // Still mounted and leaving: the state that closed it is already clear.
      expect(sheet.className).toContain('sheetClosing')
      await waitFor(() => expect(sheet).not.toBeInTheDocument(), { timeout: 1000 })
    } finally {
      setMotionDisabledForTests(true)
    }
  })

  it('holds the month still for as long as rows are being selected', async () => {
    const previous = await openTransactions()
    expect(locked(previous())).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(locked(previous())).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(locked(previous())).toBe(false)
  })

  it('hides the add-transaction FAB while rows are selected, on the same corner as the selection bar', async () => {
    await openTransactions()
    expect(screen.getByRole('button', { name: 'Add transaction' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
  })

  it('leaves the add button off Settings and brings it back on the next tab', async () => {
    await openTransactions()
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]!)
    await screen.findAllByText('Preferences')
    expect(screen.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]!)
    expect(await screen.findByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
  })

  it('says why the month does not change while rows are selected', async () => {
    const previous = await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))

    fireEvent.click(previous())

    expect(screen.getByText('Finish or cancel the selection to change the month')).toBeInTheDocument()
    expect(previous().parentElement).toHaveTextContent('July 2026')
  })

  it('lets go when the selection ends by leaving the tab and coming back', async () => {
    // No handler runs when the tab unmounts. Transactions then comes back with nothing
    // selected, and without the reset the shell would still hold its month locked.
    const previous = await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(locked(previous())).toBe(true)

    fireEvent.click(screen.getAllByRole('button', { name: 'Dashboard' })[0]!)
    expect(locked(previous())).toBe(false)
    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]!)
    await screen.findByText('Row 2')

    expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument()
    expect(locked(previous())).toBe(false)
  })

  it('says why search does nothing while rows are selected', async () => {
    await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))

    fireEvent.click(screen.getByRole('button', { name: 'Search is locked while rows are selected' }))

    expect(screen.getByText('Finish or cancel the selection to search or filter')).toBeInTheDocument()
  })

  it('keeps its month when a refresh brings in a newer one mid-selection', async () => {
    // With no month picked the header follows the newest. Mid-selection that would swap
    // July's list for August's, and the locked arrows could not bring July back.
    const source = twoMonths()
    const previous = await openTransactions(source)
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByText('1 selected')).toBeInTheDocument()

    // A row in a newer month is saved elsewhere, and the refresh finds it.
    source.dataset = withRows([row(1, '2026-06'), row(2, '2026-07'), row(3, '2026-08')])
    source.move()
    const refresh = screen.getByRole('button', { name: 'Refresh data' })
    fireEvent.click(refresh)
    await waitFor(() => expect(refresh).toBeEnabled())

    expect(previous().parentElement).toHaveTextContent('July 2026')
    expect(screen.getByText('Row 2')).toBeInTheDocument()
    expect(screen.getByText('1 selected')).toBeInTheDocument()

    // Once the selection ends, the header follows the newest month again.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Row 3')).toBeInTheDocument()
    expect(previous().parentElement).toHaveTextContent('August 2026')
  })

  it('keeps the selection when Escape closes the edit sheet', async () => {
    // The sheet and select mode both close on Escape. Backing out of an edit used to
    // clear every chosen row as well.
    await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit selected')).toBeInTheDocument()

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByText('Edit selected')).not.toBeInTheDocument())
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('keeps the selection when Escape closes the navigation menu', async () => {
    // The menu comes from folio-shell and does not mark the key as used.
    await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    // Since folio-shell 1.6.2 the menu fades out over 150ms rather than cutting,
    // so it leaves inert first and unmounts a beat later.
    expect(screen.getByRole('dialog')).toHaveAttribute('inert')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('1 selected')).toBeInTheDocument()
  })

  it('keeps a way out of select mode when the app goes offline', async () => {
    // Offline is read-only, which used to take away the bar and Cancel while select mode,
    // and the month and filter locks with it, stayed on.
    const previous = await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))

    act(() => {
      window.dispatchEvent(new Event('offline'))
    })

    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument()
    expect(locked(previous())).toBe(false)
  })

  it('shows the month you step to when the list was on all dates', async () => {
    // Before, the header moved to June while the list stayed on every month.
    await openTransactions()
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(await screen.findByText('Row 1')).toBeInTheDocument()
    expect(screen.getByText('Row 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))

    await waitFor(() => expect(screen.queryByText('Row 2')).not.toBeInTheDocument())
    expect(screen.getByText('Row 1')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Month' })).toBeChecked()
  })
})
