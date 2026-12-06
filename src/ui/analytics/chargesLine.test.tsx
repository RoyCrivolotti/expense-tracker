import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { CHARGES_LINE, HISTORY_WORDS } from '#src/ui/historyWords.ts'
import { MoneyFormatProvider } from '#src/ui/hooks/MoneyFormatProvider.tsx'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { OverviewView } from './overview/OverviewView'
import { SpendingView } from './spending/SpendingView'
import { SignalsCard } from './overview/SignalsCard'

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
function model(
  historyNote?: string,
  budgetCents = { home: 100_000, groceries: 60_000 },
): ExpenseModel {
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
        { id: 1, name: 'Home', monthlyBudgetCents: budgetCents.home, sortOrder: 0, active: true },
        { id: 2, name: 'Groceries', monthlyBudgetCents: budgetCents.groceries, sortOrder: 1, active: true },
      ],
      transactions,
    }),
  )
  return historyNote ? { ...built, historyNote } : built
}

function overview(
  m: ExpenseModel,
  month = '2026-03',
) {
  return render(
    <OverviewView
      model={m}
      month={month}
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

const STATES = [
  ['fetching', HISTORY_WORDS.loading],
  ['failed', HISTORY_WORDS.failed],
] as const

describe('the line on a card whose figures wait for the recurring charges', () => {
  it.each(STATES)('is on each card that reads them while they are %s, and on no other', (state, note) => {
    const line = CHARGES_LINE[state]
    overview(model(note))
    for (const title of DEPENDENT) expect(within(cardOf(title)).getByText(line), String(title)).toBeTruthy()
    for (const title of INDEPENDENT) expect(within(cardOf(title)).queryByText(line), title).toBeNull()
    const highlights = [/Groceries is \d+% below your 3-month average/, /Flexible spending is (ahead of|on) pace/]
    for (const title of highlights) expect(within(cardOf(title)).getByText(line), String(title)).toBeTruthy()
    // One set of cards for both, and nothing else: the other state's line is nowhere.
    const other = CHARGES_LINE[state === 'fetching' ? 'failed' : 'fetching']
    expect(screen.queryAllByText(other)).toEqual([])
    expect(screen.getAllByText(line)).toHaveLength(DEPENDENT.length + highlights.length)
  })

  it('is gone once they have arrived, and is not shown offline, where the note at the top says what they use', () => {
    for (const note of [undefined, HISTORY_WORDS.offline]) {
      const { unmount } = overview(model(note))
      for (const line of Object.values(CHARGES_LINE)) expect(screen.queryAllByText(line), String(note)).toEqual([])
      unmount()
    }
  })

  it.each(STATES)('is not on what is waiting for something the charges do not give, %s', (state, note) => {
    const line = CHARGES_LINE[state]
    // What changed with no month before the one shown, which says it waits for one.
    overview(model(note), '2025-12')
    expect(within(cardOf('What changed')).getByText(/Shows once there is an earlier month/)).toBeTruthy()
    expect(within(cardOf('What changed')).queryByText(line)).toBeNull()
    cleanup()
    // The pace with no budget at all, which says it waits for budgets.
    overview(model(note, { home: 0, groceries: 0 }))
    expect(
      within(cardOf('Flexible spending pace')).getByText(/Shows once your categories have monthly budgets/),
    ).toBeTruthy()
    expect(within(cardOf('Flexible spending pace')).queryByText(line)).toBeNull()
  })

  it('is never on a month ready to count, which the charges do not change', () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <SignalsCard
          signals={[
            { kind: 'cashReady', tone: 'info', month: '2026-02' },
            {
              kind: 'mover',
              tone: 'good',
              categoryId: 2,
              name: 'Groceries',
              pct: 90,
              currentCents: 400,
              baselineCents: 40_000,
            },
          ]}
          onShowView={vi.fn()}
          charges="failed"
        />
      </MoneyFormatProvider>,
    )
    const ready = screen.getByText(/is ready to count/).closest('section')!
    expect(within(ready).queryByText(CHARGES_LINE.failed)).toBeNull()
    expect(screen.getAllByText(CHARGES_LINE.failed)).toHaveLength(1)
  })

  it.each(STATES)(
    'is in Spending only when grouped fixed against flexible, on the list and a group, %s',
    (state, note) => {
      const line = CHARGES_LINE[state]
      render(
        <SpendingView model={model(note)} month="2026-03" basis="committed" today="2026-03-20" openMonth="2026-03" />,
      )
      // A group of another grouping does not depend on the charges, so its detail says nothing either.
      for (const grouping of ['Category', 'Description']) {
        fireEvent.click(screen.getByRole('radio', { name: grouping }))
        fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!)
        expect(screen.getAllByRole('button', { expanded: true }).length, grouping).toBeGreaterThan(0)
        expect(screen.queryAllByText(line), grouping).toEqual([])
      }
      fireEvent.click(screen.getByRole('radio', { name: 'Fixed / flexible' }))
      expect(screen.getAllByText(line)).toHaveLength(1)
      fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!)
      expect(screen.getAllByText(line)).toHaveLength(2)
    },
  )
})
