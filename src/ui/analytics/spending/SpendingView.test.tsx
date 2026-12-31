import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { makeDataset, makeLabel, makeTransaction } from '#src/testing/factories.ts'
import { downloadCsv } from '#src/data/exportCsv.ts'
import { presetFor } from './presetFor'
import { SpendingView } from './SpendingView'

vi.mock('#src/data/exportCsv.ts', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  // jsdom has no URL.createObjectURL; the CSV content is what matters here.
  return { ...mod, downloadCsv: vi.fn() }
})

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

let nextId = 1
function txn(partial: Partial<Transaction>): Transaction {
  return makeTransaction({ id: nextId++, ...partial })
}

function model() {
  return buildExpenseModel(
    makeDataset({
      categories: [
        { id: 1, name: 'Groceries', monthlyBudgetCents: 40_000, sortOrder: 0, active: true },
        { id: 2, name: 'Dining', monthlyBudgetCents: 0, sortOrder: 1, active: true },
      ],
      labels: [makeLabel({ id: 1, name: 'Porto trip' })],
      transactions: [
        txn({
          date: '2026-02-05',
          budgetMonth: '2026-02',
          categoryId: 1,
          description: 'shop feb',
          amountCents: 30_000,
        }),
        txn({
          date: '2026-03-05',
          budgetMonth: '2026-03',
          categoryId: 1,
          description: 'big shop',
          amountCents: 25_000,
        }),
        txn({
          date: '2026-03-08',
          budgetMonth: '2026-03',
          categoryId: 2,
          description: 'dinner',
          amountCents: 8_000,
          labelIds: [1],
        }),
      ],
    }),
  )
}

function renderView(basis: 'committed' | 'paid' = 'committed') {
  const onOpenTransactions = vi.fn()
  const m = model()
  const element = (month: string) => (
    <SpendingView
      model={m}
      month={month}
      basis={basis}
      today="2026-03-20"
      openMonth="2026-03"
      onOpenTransactions={onOpenTransactions}
    />
  )
  const { rerender } = render(element('2026-03'))
  return { onOpenTransactions, showMonth: (month: string) => rerender(element(month)) }
}

describe('SpendingView', () => {
  it('ranks the rows and opens a detail pane with the deep link into Transactions', () => {
    const { onOpenTransactions } = renderView()
    const rows = screen.getAllByRole('button', { expanded: false })
    expect(rows[0]?.textContent).toContain('Groceries')

    fireEvent.click(screen.getByRole('button', { name: /Groceries/ }))
    expect(screen.getByText('Biggest this month')).toBeInTheDocument()
    expect(screen.getByText('big shop')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open in Transactions' }))
    expect(onOpenTransactions).toHaveBeenCalledWith({ categoryId: 1, month: '2026-03' })
  })

  it('holds the list or grid switch and the sort in the card, and what it is grouped by on the page', () => {
    renderView()

    const card = screen.getByRole('heading', { level: 3, name: 'March 2026' }).closest('section')!
    expect(card).toContainElement(screen.getByRole('radiogroup', { name: 'Spending mode' }))
    expect(card).toContainElement(screen.getByRole('radiogroup', { name: 'Sort spending' }))
    expect(card).not.toContainElement(screen.getByRole('radiogroup', { name: 'Group spending by' }))
  })

  it('keeps the focus on the switch when it turns the list into the grid', () => {
    renderView()
    const grid = screen.getByRole('radio', { name: 'Grid' })
    grid.focus()
    fireEvent.click(grid)

    const card = screen.getByRole('heading', { level: 3, name: 'Month by month' }).closest('section')!
    expect(card).toContainElement(screen.getByRole('table'))
    expect(card).toContainElement(screen.getByRole('button', { name: 'Export CSV' }))
    expect(screen.getByRole('radio', { name: 'Grid' })).toHaveFocus()
  })

  it('asks Transactions for posted rows only when the basis is paid, so the list sums to the row', () => {
    const { onOpenTransactions } = renderView('paid')
    fireEvent.click(screen.getByRole('button', { name: /Groceries/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Open in Transactions' }))
    expect(onOpenTransactions).toHaveBeenCalledWith({ categoryId: 1, month: '2026-03', status: 'posted' })
  })

  it('closes the open detail when the month changes', () => {
    const { showMonth } = renderView()
    fireEvent.click(screen.getByRole('button', { name: /Groceries/ }))
    expect(screen.getByText('Biggest this month')).toBeInTheDocument()

    showMonth('2026-02')
    expect(screen.getByRole('button', { name: /Groceries/ })).toBeInTheDocument()
    expect(screen.queryByText('Biggest this month')).toBeNull()
  })

  it('ranks by amount by default and by item count on request', () => {
    const many = buildExpenseModel(
      makeDataset({
        categories: [
          { id: 1, name: 'Rent', monthlyBudgetCents: 0, sortOrder: 0, active: true },
          { id: 2, name: 'Coffee', monthlyBudgetCents: 0, sortOrder: 1, active: true },
        ],
        transactions: [
          txn({ date: '2026-03-01', budgetMonth: '2026-03', categoryId: 1, description: 'rent', amountCents: 120_000 }),
          ...[3, 4, 5].map((d) =>
            txn({
              date: `2026-03-0${d}`,
              budgetMonth: '2026-03',
              categoryId: 2,
              description: 'flat white',
              amountCents: 400,
            }),
          ),
        ],
      }),
    )
    render(<SpendingView model={many} month="2026-03" basis="committed" today="2026-03-20" openMonth="2026-03" />)
    const order = () => screen.getAllByRole('button', { expanded: false }).map((b) => b.textContent ?? '')
    expect(order()[0]).toContain('Rent')

    fireEvent.click(screen.getByRole('radio', { name: 'By items' }))
    expect(order()[0]).toContain('Coffee')
    expect(order()[0]).toContain('3 items')

    fireEvent.click(screen.getByRole('radio', { name: 'By amount' }))
    expect(order()[0]).toContain('Rent')
  })

  it('regroups by label, counting only labelled spend', () => {
    renderView()
    fireEvent.click(screen.getByRole('radio', { name: 'Label' }))
    expect(screen.getByText('Porto trip')).toBeInTheDocument()
    expect(screen.queryByText('Groceries')).toBeNull()
  })

  it('keeps the exact grid one tap away, with the group-by control out of the way', () => {
    renderView()
    expect(screen.getByRole('radio', { name: 'Label' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }))
    expect(screen.getByText('YTD (2026)')).toBeInTheDocument()
    // The grid is categories-only; a group-by control over it would lie.
    expect(screen.queryByRole('radio', { name: 'Label' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument()
  })

  it('exports the same rows the grid shows', () => {
    renderView()
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [name, csv] = vi.mocked(downloadCsv).mock.calls[0]!
    expect(name).toBe('monthly-summary-2026-03.csv')
    expect(csv).toContain('Groceries')
    expect(csv).toContain('Dining')
  })
})

describe('presetFor', () => {
  it('maps groupings to filter presets, and none for fixed/flexible', () => {
    const base = {
      key: '7',
      name: 'Market Hall',
      currentCents: 0,
      unpaidCents: 0,
      budgetCents: null,
      shouldBeTodayCents: null,
      spark: [],
      avg3Cents: null,
      txnCount: 0,
    }
    expect(presetFor('category', base, '2026-03', 'committed')).toEqual({ categoryId: 7, month: '2026-03' })
    expect(presetFor('label', base, '2026-03', 'committed')).toEqual({ labelIds: [7], month: '2026-03' })
    expect(presetFor('description', base, '2026-03', 'committed')).toEqual({ query: 'Market Hall', month: '2026-03' })
    expect(presetFor('fixedFlexible', base, '2026-03', 'committed')).toBeNull()
  })

  it('narrows every stored grouping to posted rows on the paid basis', () => {
    const base = {
      key: '7',
      name: 'Market Hall',
      currentCents: 0,
      unpaidCents: 0,
      budgetCents: null,
      shouldBeTodayCents: null,
      spark: [],
      avg3Cents: null,
      txnCount: 0,
    }
    expect(presetFor('category', base, '2026-03', 'paid')).toEqual({
      categoryId: 7,
      month: '2026-03',
      status: 'posted',
    })
    expect(presetFor('label', base, '2026-03', 'paid')).toEqual({ labelIds: [7], month: '2026-03', status: 'posted' })
    expect(presetFor('description', base, '2026-03', 'paid')).toEqual({
      query: 'Market Hall',
      month: '2026-03',
      status: 'posted',
    })
    expect(presetFor('fixedFlexible', base, '2026-03', 'paid')).toBeNull()
  })
})
