import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import type { TransactionListRow } from '#src/engine/index.ts'
import { buildLookup } from '../format'
import { makeDataset, makeLabel } from '#src/testing/factories.ts'
import { TransactionList } from './TransactionList'
import rowStyles from './StatementSummaryRow.module.css'

const lookup = buildLookup(
  makeDataset({
    categories: [{ id: 1, name: 'Investments', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    accounts: [{ id: 1, name: 'Santander Debit', kind: 'debit', settlement: 'immediate', active: true }],
  }),
)

function txn(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 1,
    date: '2026-07-15',
    budgetMonth: '2026-07',
    description: 'Degiro',
    accountId: 1,
    categoryId: 1,
    type: 'investment',
    amountCents: 250_000,
    cancelled: false,
    status: 'posted',
    ...overrides,
  }
}

function rows(...transactions: Transaction[]): TransactionListRow[] {
  return transactions.map((t) => ({ kind: 'transaction' as const, txn: t }))
}

describe('TransactionList budget month pill', () => {
  it('labels every row of a single-month list, even where the dates agree with it', () => {
    render(
      <TransactionList
        rows={rows(
          txn({ id: 1, date: '2026-07-15', budgetMonth: '2026-07' }),
          txn({ id: 2, date: '2026-07-20', budgetMonth: '2026-07' }),
        )}
        lookup={lookup}
      />,
    )
    expect(screen.getAllByText("Jul '26")).toHaveLength(2)
  })

  it('labels every row once the list mixes budget months', () => {
    render(
      <TransactionList
        rows={rows(
          txn({ id: 1, date: '2026-07-15', budgetMonth: '2026-07' }),
          txn({ id: 2, date: '2026-06-10', budgetMonth: '2026-06' }),
        )}
        lookup={lookup}
      />,
    )
    expect(screen.getByText("Jul '26")).toBeTruthy()
    expect(screen.getByText("Jun '26")).toBeTruthy()
  })

  it('keeps the amount and both badges in the right rail, off the meta line', () => {
    render(<TransactionList rows={rows(txn({ status: 'forecast' }))} lookup={lookup} />)
    const rail = screen.getByText("Jul '26").closest<HTMLElement>('[class*="amountRail"]')
    expect(rail).toContainElement(screen.getByText(/2\.500,00/))
    expect(rail).toContainElement(screen.getByText('Forecast'))
    expect(rail).not.toContainElement(screen.getByText('Investments · Santander Debit'))
  })

  it('names the budget month, not the calendar month the date falls in', () => {
    render(<TransactionList rows={rows(txn({ date: '2026-07-31', budgetMonth: '2026-08' }))} lookup={lookup} />)
    expect(screen.getByText("Aug '26")).toHaveAttribute('title', 'Budget month: August 2026')
    expect(screen.queryByText("Jul '26")).toBeNull()
  })

  it('labels rows in the flat layout too, as the dashboard recent-activity list uses', () => {
    render(
      <TransactionList
        rows={rows(
          txn({ id: 1, date: '2026-07-15', budgetMonth: '2026-07' }),
          txn({ id: 2, date: '2026-06-10', budgetMonth: '2026-06' }),
        )}
        lookup={lookup}
        flat
        showDate
      />,
    )
    expect(screen.getByText("Jul '26")).toBeTruthy()
    expect(screen.getByText("Jun '26")).toBeTruthy()
  })

  it('leaves statement-payment rows alone, since they spell their month out already', () => {
    render(
      <TransactionList
        rows={[
          { kind: 'transaction', txn: txn({ date: '2026-07-15', budgetMonth: '2026-07' }) },
          {
            kind: 'statement-payment',
            key: '2:2026-06',
            date: '2026-06-15',
            budgetMonth: '2026-06',
            cardAccountId: 2,
            debitAccountId: 1,
            amountCents: 137_345,
            cardName: 'Iberia Icon',
          },
        ]}
        lookup={lookup}
      />,
    )
    expect(screen.getAllByText("Jul '26")).toHaveLength(1)
    expect(screen.queryByText("Jun '26")).toBeNull()
    expect(screen.getByText(/June 2026/)).toBeTruthy()
  })

  it('keeps a statement payment in its own box among the transactions: only the statement cards draw it plain', () => {
    render(
      <TransactionList
        rows={[
          {
            kind: 'statement-payment',
            key: '2:2026-06',
            date: '2026-06-15',
            budgetMonth: '2026-06',
            cardAccountId: 2,
            debitAccountId: 1,
            amountCents: 137_345,
            cardName: 'Iberia Icon',
          },
        ]}
        lookup={lookup}
      />,
    )

    const item = screen.getByText('Iberia Icon statement').closest(`.${rowStyles.item}`)
    expect(item).not.toBeNull()
    expect(item).not.toHaveClass(rowStyles.plain!)
  })
})

describe('TransactionList filtered to one budget month', () => {
  const july = rows(
    txn({ id: 1, description: 'Same month', date: '2026-07-15', budgetMonth: '2026-07' }),
    txn({ id: 2, description: 'Counted in July', date: '2026-06-30', budgetMonth: '2026-07' }),
  )

  it('shows the month only on a row dated in another month, the case the pill exists for', () => {
    render(<TransactionList rows={july} lookup={lookup} listMonth="2026-07" />)
    expect(screen.getAllByText("Jul '26")).toHaveLength(1)
    const moved = screen.getByText('Counted in July').closest('button')
    expect(moved).toContainElement(screen.getByText("Jul '26"))
  })

  it('shows it on a row budgeted outside the list month, which a list still holding the last filter can show', () => {
    render(
      <TransactionList
        rows={rows(txn({ id: 3, date: '2026-06-10', budgetMonth: '2026-06' }))}
        lookup={lookup}
        listMonth="2026-07"
      />,
    )
    expect(screen.getByText("Jun '26")).toBeTruthy()
  })

  it('keeps the rule in select mode, where the row is drawn inside a checkbox label', () => {
    render(<TransactionList rows={july} lookup={lookup} listMonth="2026-07" selectMode selectedIds={new Set([1])} />)
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getAllByText("Jul '26")).toHaveLength(1)
  })

  it('keeps the rule for rows that swipe', () => {
    render(<TransactionList rows={july} lookup={lookup} listMonth="2026-07" swipeDelete onDelete={vi.fn()} />)
    expect(screen.getAllByText("Jul '26")).toHaveLength(1)
  })

  it('keeps the rule for the rows of a flagged preview, which carry a clear-flag action', () => {
    render(<TransactionList rows={july} lookup={lookup} listMonth="2026-07" flat onClearFlag={vi.fn()} />)
    expect(screen.getAllByRole('button', { name: 'Clear flag' })).toHaveLength(2)
    expect(screen.getAllByText("Jul '26")).toHaveLength(1)
  })
})

describe('TransactionList status', () => {
  it('says forecast and cancelled as a word under the amount, not a pill', () => {
    render(
      <TransactionList rows={rows(txn({ status: 'forecast' }), txn({ id: 2, status: 'cancelled' }))} lookup={lookup} />,
    )
    expect(screen.getByText('Forecast')).toHaveAttribute('data-status', 'forecast')
    expect(screen.getByText('Cancelled')).toHaveAttribute('data-status', 'cancelled')
  })
})

describe('TransactionList swipe mode', () => {
  it('hands its optional callbacks down to the swipe row once swipeDelete is on', async () => {
    // swipeEnabled only turns on with swipeDelete *and* at least one of
    // onDelete/onDuplicate — gathered into one row via swipeRowProps rather
    // than four separate ternaries on TransactionRow itself.
    const onSelect = vi.fn()
    const onDelete = vi.fn()
    render(
      <TransactionList
        rows={rows(txn({ id: 1, description: 'Madrid hotel' }))}
        lookup={lookup}
        swipeDelete
        onSelect={onSelect}
        onDelete={onDelete}
      />,
    )

    await userEvent.click(screen.getByText('Madrid hotel'))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }))
  })
})

describe('TransactionList onClearFlag', () => {
  it('renders a trailing clear-flag action when passed', async () => {
    const onClearFlag = vi.fn()
    render(
      <TransactionList
        rows={rows(txn({ id: 1, description: 'Madrid hotel' }))}
        lookup={lookup}
        flat
        onClearFlag={onClearFlag}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Clear flag' }))
    expect(onClearFlag).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }))
  })

  it('renders the plain row with no second button when absent', () => {
    render(<TransactionList rows={rows(txn({ id: 1, description: 'Madrid hotel' }))} lookup={lookup} flat />)

    expect(screen.queryByRole('button', { name: 'Clear flag' })).not.toBeInTheDocument()
  })

  it('still opens the row for editing when a clear-flag action sits next to it', async () => {
    // The Flagged card's preview rows are both tappable (edit) and clearable (×)
    // at once — the two buttons are siblings, not nested, so neither should
    // steal the other's click.
    const onSelect = vi.fn()
    const row = txn({ id: 1, description: 'Madrid hotel' })
    render(<TransactionList rows={rows(row)} lookup={lookup} flat onClearFlag={vi.fn()} onSelect={onSelect} />)

    await userEvent.click(screen.getByText('Madrid hotel'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }))
  })
})

describe('TransactionList label chips', () => {
  const trip = makeLabel({ id: 1, name: 'Japan trip' })
  const work = makeLabel({ id: 2, name: 'Work trip', color: '#f59e0b', sortOrder: 1 })
  const move = makeLabel({ id: 3, name: 'Moving', color: '#ef4444', sortOrder: 2 })

  const labelLookup = buildLookup(
    makeDataset({
      categories: [{ id: 1, name: 'Investments', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Santander Debit', kind: 'debit', settlement: 'immediate', active: true }],
      labels: [trip, work, move],
    }),
  )

  it('shows no chip row on a transaction with no labels', () => {
    render(<TransactionList rows={rows(txn())} lookup={labelLookup} />)
    expect(screen.queryByText('Japan trip')).not.toBeInTheDocument()
  })

  it('shows a single chip', () => {
    render(<TransactionList rows={rows(txn({ labelIds: [1] }))} lookup={labelLookup} />)
    expect(screen.getByText('Japan trip')).toBeInTheDocument()
  })

  it('shows every chip up to the visible limit without an overflow pill', () => {
    render(<TransactionList rows={rows(txn({ labelIds: [1, 2] }))} lookup={labelLookup} />)
    expect(screen.getByText('Japan trip')).toBeInTheDocument()
    expect(screen.getByText('Work trip')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d/)).not.toBeInTheDocument()
  })

  it('collapses labels beyond the visible limit into a "+N" pill', () => {
    render(<TransactionList rows={rows(txn({ labelIds: [1, 2, 3] }))} lookup={labelLookup} />)
    expect(screen.getByText('Japan trip')).toBeInTheDocument()
    expect(screen.getByText('Work trip')).toBeInTheDocument()
    expect(screen.queryByText('Moving')).not.toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })

  it('drops a label id that no longer resolves, rather than rendering a broken chip', () => {
    render(<TransactionList rows={rows(txn({ labelIds: [999] }))} lookup={labelLookup} />)
    expect(screen.queryByText(/^\+\d/)).not.toBeInTheDocument()
    expect(screen.getByText('Degiro')).toBeInTheDocument()
  })
})

describe('TransactionList collapsible date groups', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it("hides a day's rows on toggle but keeps its header", async () => {
    render(<TransactionList rows={rows(txn({ id: 1, description: 'Degiro' }))} lookup={lookup} />)
    expect(screen.getByText('Degiro')).toBeVisible()

    await userEvent.click(screen.getByRole('button', { expanded: true }))
    expect(screen.getByText('Degiro')).not.toBeVisible()
    expect(screen.getByRole('button', { expanded: false })).toBeVisible()
  })

  it("keeps a collapsed day's rows in the page so they can fold, but out of reach", async () => {
    render(<TransactionList rows={rows(txn({ id: 1, description: 'Degiro' }))} lookup={lookup} />)
    const toggle = screen.getByRole('button', { expanded: true })
    const rowsBox = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(rowsBox).not.toHaveAttribute('inert')

    await userEvent.click(toggle)

    // Not removed, which is what lets them fold; inert stands in for what `hidden` did for
    // taps, focus and screen readers.
    expect(screen.getByText('Degiro')).toBeInTheDocument()
    expect(rowsBox).toHaveAttribute('inert')
    expect(rowsBox.className).toContain('dayRowsCollapsed')

    await userEvent.click(screen.getByRole('button', { expanded: false }))
    expect(rowsBox).not.toHaveAttribute('inert')
    expect(rowsBox.className).not.toContain('dayRowsCollapsed')
  })

  it('expands again on a second toggle', async () => {
    render(<TransactionList rows={rows(txn({ id: 1, description: 'Degiro' }))} lookup={lookup} />)
    await userEvent.click(screen.getByRole('button', { expanded: true }))
    await userEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByText('Degiro')).toBeVisible()
  })

  it('collapsing one day leaves a different day expanded', async () => {
    render(
      <TransactionList
        rows={rows(
          txn({ id: 1, date: '2026-07-16', description: 'Later txn' }),
          txn({ id: 2, date: '2026-07-15', description: 'Earlier txn' }),
        )}
        lookup={lookup}
      />,
    )
    const toggles = screen.getAllByRole('button', { expanded: true })
    expect(toggles).toHaveLength(2)

    await userEvent.click(toggles[0]!)
    expect(screen.getByText('Later txn')).not.toBeVisible()
    expect(screen.getByText('Earlier txn')).toBeVisible()
  })

  it('lets the add button open its own flow without toggling collapse', async () => {
    const onAddForDate = vi.fn()
    render(
      <TransactionList
        rows={rows(txn({ id: 1, description: 'Degiro' }))}
        lookup={lookup}
        onAddForDate={onAddForDate}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /^Add transaction/ }))
    expect(onAddForDate).toHaveBeenCalledWith('2026-07-15')
    expect(screen.getByText('Degiro')).toBeVisible()
  })

  it('keeps the day select-all control and its indicator working while collapsed', async () => {
    const onToggleDate = vi.fn()
    const { container } = render(
      <TransactionList
        rows={rows(txn({ id: 1 }))}
        lookup={lookup}
        selectMode
        selectedIds={new Set([1])}
        onToggleDate={onToggleDate}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: /^Collapse/ }))
    const dayHeader = container.querySelector('[data-state]')
    expect(dayHeader).toHaveAttribute('data-state', 'all')

    const daySelectBtn = container.querySelector<HTMLButtonElement>('[class*="daySelectBtn"]')
    await userEvent.click(daySelectBtn!)
    expect(onToggleDate).toHaveBeenCalledWith([1])
  })

  it('remembers a collapsed day across remounts', async () => {
    const ui = <TransactionList rows={rows(txn({ id: 1, description: 'Degiro' }))} lookup={lookup} />
    const { unmount } = render(ui)
    await userEvent.click(screen.getByRole('button', { expanded: true }))
    expect(screen.getByText('Degiro')).not.toBeVisible()
    unmount()

    render(ui)
    expect(screen.getByText('Degiro')).not.toBeVisible()
  })
})

describe('TransactionList with nothing to list', () => {
  it('says there are no transactions yet when the account has none, with no filter to clear', () => {
    render(<TransactionList rows={[]} lookup={lookup} accountEmpty canAdd onClearFilters={vi.fn()} />)
    expect(screen.getByText('No transactions yet. Tap + to add one.')).toBeInTheDocument()
    expect(screen.queryByText(/match these filters/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })

  it('says Loading rather than that the account is empty while the rows are on their way', () => {
    render(<TransactionList rows={[]} lookup={lookup} accountEmpty canAdd loading />)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  it('says only that there are none yet when the viewer has no + to tap', () => {
    render(<TransactionList rows={[]} lookup={lookup} accountEmpty />)
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Tap \+/)).toBeNull()
  })

  it('blames the filters when the account has transactions', () => {
    render(<TransactionList rows={[]} lookup={lookup} />)
    expect(screen.getByText('No transactions match these filters.')).toBeInTheDocument()
  })
})

describe('TransactionList empty', () => {
  it('shows the empty nest when the account has no transactions at all', () => {
    render(<TransactionList rows={[]} lookup={lookup} accountEmpty />)
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument()
    expect(screen.getByTestId('logo')).toBeInTheDocument()
  })

  it('keeps the plain diamond when only the filters leave nothing', () => {
    render(<TransactionList rows={[]} lookup={lookup} />)
    expect(screen.getByText('No transactions match these filters.')).toBeInTheDocument()
    expect(screen.queryByTestId('logo')).toBeNull()
  })
})
