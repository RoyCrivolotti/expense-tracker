import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  return Object.assign(parts, { canWrite: false, load: vi.fn().mockResolvedValue(dataset) }) as typeof parts &
    ExpenseDataSource & { load: ReturnType<typeof vi.fn> }
}

const app = (source: LedgerSource) => (
  <ToastProvider>
    <ExpensesApp source={source} hubGrants={allGroupsGranted()} />
  </ToastProvider>
)

describe('ExpensesApp', () => {
  it('reads the ledger in parts, and never the whole dataset', async () => {
    const source = servingSource()
    render(app(source))
    await screen.findByText('Recent activity')
    expect(source.load).not.toHaveBeenCalled()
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
      <ExpensesAppView source={{ canWrite: false, load: vi.fn() }} hubGrants={allGroupsGranted()} data={d} />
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
