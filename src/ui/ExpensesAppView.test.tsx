import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataSource, LedgerSource } from '../data/dataSource'
import { allGroupsGranted } from '../domain/accessGroups'
import { memorySource } from '../testing/ledgerSource'
import { syntheticLedger } from '../testing/syntheticLedger'
import { buildExpenseModel } from './buildExpenseModel'
import { ExpensesApp, ExpensesAppView } from './ExpensesApp'
import { ToastProvider } from './hooks/ToastProvider'
import type { ExpenseData } from './useExpenseData'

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

const dataset = syntheticLedger({ months: 8, perMonth: 8, seed: 6 })
const months = [...new Set(dataset.transactions.map((t) => t.budgetMonth))].sort()

function servingSource() {
  const parts = memorySource(dataset)
  return Object.assign(parts, { canWrite: false }) as typeof parts & ExpenseDataSource
}

const app = (source: LedgerSource) => (
  <ToastProvider>
    <ExpensesApp source={source} hubGrants={allGroupsGranted()} />
  </ToastProvider>
)

describe('ExpensesApp', () => {
  it('reads the ledger in parts', async () => {
    const source = servingSource()
    render(app(source))
    await screen.findByText('Recent activity')
    expect(source.calls[0]).toBe('reference')
  })
})

describe('ExpensesAppView, a model that holds only the months looked at', () => {
  function data(over: Partial<ExpenseData> = {}): ExpenseData {
    return {
      status: 'ready',
      model: buildExpenseModel(dataset),
      refreshing: false,
      refreshOutcome: null,
      reload: vi.fn(),
      applyPatch: vi.fn(),
      ...over,
    }
  }

  const view = (d: ExpenseData) => (
    <ToastProvider>
      <ExpensesAppView source={{ canWrite: false }} hubGrants={allGroupsGranted()} data={d} />
    </ToastProvider>
  )

  it('tells the model which month is shown, and again when the month changes', async () => {
    const viewMonth = vi.fn()
    render(view(data({ viewMonth })))
    await screen.findByText('Recent activity')
    expect(viewMonth).toHaveBeenLastCalledWith(months.at(-1))
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    await waitFor(() => expect(viewMonth).toHaveBeenLastCalledWith(months.at(-2)))
  })

  it('says so, and leaves what is shown unpressable, while the rows of the month are read', async () => {
    render(view(data({ viewMonth: vi.fn(), hydrating: true })))
    const status = await screen.findByRole('status', { name: '' })
    expect(status).toHaveTextContent(/^Loading .*20\d\d…$/)
    expect(status.parentElement).toHaveAttribute('aria-busy', 'true')
  })

  it('shows no loading state when nothing is being read', async () => {
    render(view(data({ viewMonth: vi.fn(), hydrating: false })))
    await screen.findByText('Recent activity')
    expect(screen.queryByText(/^Loading .*…$/)).toBeNull()
  })
})

describe('ExpensesAppView, a saved copy while the server is read behind it', () => {
  const SAVED_AT = '2026-11-30T10:00:00.000Z'

  function data(over: Partial<ExpenseData> = {}): ExpenseData {
    return {
      status: 'ready',
      model: buildExpenseModel(dataset),
      refreshing: false,
      refreshOutcome: null,
      reload: vi.fn(),
      applyPatch: vi.fn(),
      fromCache: true,
      snapshotAt: SAVED_AT,
      ...over,
    }
  }

  const view = (
    d: ExpenseData,
    source: ExpenseDataSource = { canWrite: true },
  ) => (
    <ToastProvider>
      <ExpensesAppView source={source} hubGrants={allGroupsGranted()} data={d} />
    </ToastProvider>
  )

  const refresh = () => screen.getByRole('button', { name: 'Refresh data' })
  const canAdd = () => screen.queryByRole('button', { name: 'Add transaction' }) !== null

  it('offers nothing to change and says nothing of the server, with the refresh button busy', async () => {
    render(view(data({ catchingUp: true })))
    await screen.findByText('Recent activity')
    expect(canAdd()).toBe(false)
    expect(screen.queryByText('Showing saved data')).toBeNull()
    expect(refresh()).toBeDisabled()
    expect(refresh().className).toMatch(/spinning/)
  })

  it('says the server could not be reached once it has had its time, with the refresh button to try again', async () => {
    const { rerender } = render(view(data({ catchingUp: true })))
    await screen.findByText('Recent activity')
    rerender(view(data({ catchingUp: false })))
    expect(await screen.findByText('Showing saved data')).toBeInTheDocument()
    expect(canAdd()).toBe(false)
    expect(refresh()).toBeEnabled()
    expect(refresh().className).not.toMatch(/spinning/)
  })

  it('offers the changes, where the reader is, once the server’s rows are in', async () => {
    const { rerender } = render(view(data({ catchingUp: true })))
    const before = await screen.findByText('Recent activity')
    rerender(view(data({ fromCache: false })))
    await waitFor(() => expect(canAdd()).toBe(true))
    expect(screen.queryByText('Showing saved data')).toBeNull()
    expect(screen.getByText('Recent activity')).toBe(before)
  })

  it('offers the setup once something can be changed, for a ledger that has not been set up, and only once', async () => {
    const empty = buildExpenseModel({ ...dataset, categories: [], accounts: [], transactions: [] })
    const { rerender } = render(view(data({ model: empty, catchingUp: true })))
    await screen.findAllByRole('button', { name: 'Settings' })
    // The setup is a chunk of its own, so it is given the time to load before it is said not to be there.
    await act(() => vi.dynamicImportSettled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()

    rerender(view(data({ model: empty, catchingUp: false })))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()

    rerender(view(data({ model: empty, fromCache: false })))
    expect(await screen.findByRole('heading', { name: 'Welcome' })).toBeInTheDocument()
  })

  it('does not offer the setup for a ledger that is set up, when changes become possible', async () => {
    const { rerender } = render(view(data({ catchingUp: true })))
    await screen.findByText('Recent activity')
    rerender(view(data({ fromCache: false })))
    await waitFor(() => expect(canAdd()).toBe(true))
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()
  })
})
