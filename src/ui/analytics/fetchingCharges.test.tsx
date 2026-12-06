import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { FETCHING_CHARGES, HISTORY_WORDS } from '#src/ui/historyWords.ts'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { OverviewView } from './overview/OverviewView'
import { SpendingView } from './spending/SpendingView'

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
const txn = (partial: Partial<Transaction>): Transaction => makeTransaction({ id: nextId++, ...partial })

/** Four months of income, rent that recurs, groceries that drop in March, and investing; March open. */
function model(historyNote?: string): ExpenseModel {
  const transactions: Transaction[] = []
  for (const [m, shop] of [
    ['2025-12', 40_000],
    ['2026-01', 40_000],
    ['2026-02', 40_000],
    ['2026-03', 4_000],
  ] as const) {
    transactions.push(
      txn({ date: `${m}-01`, budgetMonth: m, type: 'income', description: 'Payroll', amountCents: 300_000 }),
      txn({ date: `${m}-01`, budgetMonth: m, description: 'Rent', categoryId: 1, amountCents: 100_000 }),
      txn({ date: `${m}-04`, budgetMonth: m, description: `Shop ${m}`, categoryId: 2, amountCents: shop }),
    )
  }
  const built = buildExpenseModel(
    makeDataset({
      categories: [
        { id: 1, name: 'Home', monthlyBudgetCents: 100_000, sortOrder: 0, active: true },
        { id: 2, name: 'Groceries', monthlyBudgetCents: 60_000, sortOrder: 1, active: true },
      ],
      transactions,
    }),
  )
  return historyNote ? { ...built, historyNote } : built
}

function overview(m: ExpenseModel) {
  return render(
    <OverviewView
      model={m}
      month="2026-03"
      basis="committed"
      period="month"
      compare="prevMonth"
      today="2026-03-20"
      openMonth="2026-03"
      onSelectMonth={vi.fn()}
      onShowView={vi.fn()}
    />,
  )
}

/** The card a title is in. */
const cardOf = (title: string | RegExp) => screen.getByText(title).closest('section')!

/** The cards that work fixed spend out from the recurring charges, and some that never do. */
const DEPENDENT = ['Flexible spending pace', 'Where the income went', 'What changed', /Detected fixed costs/]
const INDEPENDENT = ['Spending baseline', 'Trend']

describe('the line on a card whose figures wait for the recurring charges', () => {
  it('is on each card that reads them while they are being read, and on no other', () => {
    overview(model(HISTORY_WORDS.loading))
    for (const title of DEPENDENT) expect(within(cardOf(title)).getByText(FETCHING_CHARGES), String(title)).toBeTruthy()
    for (const title of INDEPENDENT) expect(within(cardOf(title)).queryByText(FETCHING_CHARGES), title).toBeNull()
    const mover = screen.getByText(/Groceries is \d+% below your 3-month average/).closest('section')!
    expect(within(mover).getByText(FETCHING_CHARGES)).toBeTruthy()
  })

  it('is gone once they have arrived, and is not shown when they could not be read or offline', () => {
    for (const note of [undefined, HISTORY_WORDS.failed, HISTORY_WORDS.offline]) {
      const { unmount } = overview(model(note))
      expect(screen.queryAllByText(FETCHING_CHARGES), String(note)).toEqual([])
      unmount()
    }
  })

  it('is in Spending only when grouped fixed against flexible, on the list and on a group', () => {
    render(
      <SpendingView
        model={model(HISTORY_WORDS.loading)}
        month="2026-03"
        basis="committed"
        today="2026-03-20"
        openMonth="2026-03"
      />,
    )
    expect(screen.queryAllByText(FETCHING_CHARGES)).toEqual([])
    fireEvent.click(screen.getByRole('radio', { name: 'Fixed / flexible' }))
    expect(screen.getAllByText(FETCHING_CHARGES)).toHaveLength(1)
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!)
    expect(screen.getAllByText(FETCHING_CHARGES)).toHaveLength(2)
  })
})
