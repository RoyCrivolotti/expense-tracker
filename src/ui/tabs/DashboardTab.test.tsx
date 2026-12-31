import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ExpenseActions } from '../actions'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { DashboardTab } from './DashboardTab'
import { DASHBOARD_COLUMNS_MQ } from './useDashboardColumns'
import listStyles from '../components/TransactionList.module.css'

// The native date input takes a new value in one step.
vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))

let media: ReturnType<typeof installFakeMatchMedia>
beforeAll(() => {
  media = installFakeMatchMedia()
})

describe('DashboardTab on a new account', () => {
  it('draws the empty nest once, on recent transactions, and the diamond on the other empty cards', () => {
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="en-GB">
        <DashboardTab model={buildExpenseModel(makeDataset())} month="2026-12" actions={makeActions()} />
      </MoneyFormatProvider>,
    )

    expect(screen.getByText('No budgeted categories yet.')).toBeInTheDocument()
    expect(screen.getByText(/A long-range plan/)).toBeInTheDocument()
    expect(screen.getAllByTestId('logo')).toHaveLength(1)
    expect(screen.getAllByText('◇').length).toBeGreaterThanOrEqual(2)
  })

  it('sends the empty budgets and goals cards to the tabs where they are set up', () => {
    const onNavigate = vi.fn()
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="en-GB">
        <DashboardTab
          model={buildExpenseModel(makeDataset())}
          month="2026-12"
          actions={makeActions()}
          onNavigate={onNavigate}
        />
      </MoneyFormatProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Set budgets in Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Goals' }))
    expect(onNavigate.mock.calls).toEqual([['settings'], ['goals']])
  })
})

describe('DashboardTab in two columns', () => {
  /** A card statement due this month, so every section of the Dashboard is on the page. */
  const model = buildExpenseModel(
    makeDataset({
      accounts: [
        { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true },
        { id: 2, name: 'Travel Credit', kind: 'credit', settlement: 'deferred', active: true },
      ],
      transactions: [
        makeTransaction({ id: 1, accountId: 2, date: '2026-12-03', budgetMonth: '2026-12', amountCents: 1_499 }),
      ],
    }),
  )
  const sections = () =>
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.firstChild?.textContent?.trim() ?? '')
  const order = () =>
    [...document.querySelectorAll('[data-dash-section]')].map((el) => el.getAttribute('data-dash-section'))

  function draw(
    wide: boolean,
    actions: ExpenseActions = makeActions(),
  ) {
    media.setMatching((query) => wide && query === DASHBOARD_COLUMNS_MQ)
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="en-GB">
        <DashboardTab model={model} month="2026-12" actions={actions} />
      </MoneyFormatProvider>,
    )
    return actions
  }
  const cross = (wide: boolean) => act(() => media.change(DASHBOARD_COLUMNS_MQ, wide))
  const markPaid = () => screen.getByRole('button', { name: 'Mark as paid today for Travel Credit' })

  it('switches at 75em, which is 1200px at the usual text size and moves out with larger text', () => {
    expect(DASHBOARD_COLUMNS_MQ).toBe('(min-width: 75em)')
  })

  it('keeps the phone order below the switch: statements before budgets', () => {
    draw(false)

    expect(sections()).toEqual(['Card statements', 'Budgets', 'Goals', 'Recent activity'])
    expect(order()).toEqual(['figures', 'statements', 'budgets', 'goals', 'recent'])
  })

  it.each([false, true])('has each title and its control inside its card (two columns: %s)', (wide) => {
    draw(wide)

    const cards = screen.getAllByRole('heading', { level: 2 }).map((h) => h.closest('section'))
    expect(cards).toHaveLength(4)
    expect(cards).not.toContain(null)
    expect(new Set(cards).size).toBe(4)
    const recent = screen.getByRole('heading', { name: 'Recent activity' }).closest('section')!
    expect(within(recent).getByRole('radiogroup', { name: 'Recent activity sort' })).toBeInTheDocument()
    expect(within(recent).getByText('Newest by transaction date.')).toBeInTheDocument()
  })

  it('has the sort of the budgets in their card once there is a budget to sort', () => {
    const budgeted = buildExpenseModel(
      makeDataset({
        categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 50_000, sortOrder: 0, active: true }],
      }),
    )
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="en-GB">
        <DashboardTab model={budgeted} month="2026-12" />
      </MoneyFormatProvider>,
    )

    const budgets = screen.getByRole('heading', { name: 'Budgets' }).closest('section')!
    expect(within(budgets).getByText('Groceries')).toBeInTheDocument()
    fireEvent.click(within(budgets).getByRole('radio', { name: 'Most over' }))
    expect(within(budgets).getByRole('radio', { name: 'Most over' })).toBeChecked()
  })

  it('reads down the left column, figures then budgets, before the right one', () => {
    draw(true)

    expect(sections()).toEqual(['Budgets', 'Card statements', 'Goals', 'Recent activity'])
    expect(order()).toEqual(['figures', 'budgets', 'statements', 'goals', 'recent'])
  })

  it('keeps an open statement sheet, and the date picked in it, across the switch both ways', () => {
    draw(false)
    fireEvent.click(screen.getByRole('button', { name: /^Travel Credit/ }))
    const date = () =>
      within(screen.getByRole('dialog', { name: 'Travel Credit statement' })).getByLabelText('Statement paid on')
    fireEvent.change(date(), { target: { value: '2026-12-09' } })

    cross(true)
    expect(date()).toHaveValue('2026-12-09')
    cross(false)
    expect(date()).toHaveValue('2026-12-09')
  })

  it('puts the focus back where it was when a section moves column', () => {
    draw(false)
    const button = markPaid()
    button.focus()

    cross(true)
    expect(button).toHaveFocus()
    cross(false)
    expect(button).toHaveFocus()
  })

  it('saves once when the switch is crossed between two taps on a save still in flight', () => {
    const actions = draw(false, makeActions({ setStatementPaid: vi.fn(() => new Promise<void>(() => {})) }))

    fireEvent.click(markPaid())
    cross(true)
    fireEvent.click(markPaid())

    expect(actions.setStatementPaid).toHaveBeenCalledTimes(1)
    expect(markPaid()).toBeDisabled()
  })

  it('lets activity descriptions take two lines only in the two columns', () => {
    draw(false)
    const list = () =>
      screen.getByText('Recent activity').closest('[data-dash-section]')!.querySelector(`.${listStyles.list}`)!
    expect(list()).not.toHaveClass(listStyles.wrapDescriptions!)

    cross(true)
    expect(list()).toHaveClass(listStyles.wrapDescriptions!)
  })
})
