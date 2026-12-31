import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import type { Account, ExpenseDataset } from '#src/types.ts'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import { makeDataset, makeFlag, makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { buildLookup } from '../format'
import type { ExpenseModel } from '../expenseModel'
import { ToastContext, type ToastApi } from '../hooks/useToast'
import { TransactionsTab } from './TransactionsTab'
import { resetStoppedSuggestionsForTests } from './stoppedSuggestions'
import { RESULTS_ANCHOR_ID } from './scrollToResults'
import styles from './tabs.module.css'

// The native date input takes a new value in one step; the popover fallback has to be
// clicked through.
vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))

// useIsMobile reads matchMedia, which jsdom does not implement.
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
})

function modelFor(
  transactions: ReturnType<typeof makeTransaction>[],
  overrides: Partial<ExpenseDataset> = {},
): ExpenseModel {
  const dataset = makeDataset({ transactions, ...overrides })
  return {
    dataset,
    lookup: buildLookup(dataset),
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: [],
  }
}

/** The item count and net spend, scoped away from a row's own signed amount. */
function summary() {
  return within(document.getElementById(RESULTS_ANCHOR_ID)!)
}

describe('TransactionsTab — result summary', () => {
  it('says "1 item" for a single row, not "1 items"', () => {
    render(<TransactionsTab model={modelFor([makeTransaction({ id: 1 })])} month="2025-01" />)

    expect(summary().getByText('1 item')).toBeInTheDocument()
    expect(summary().queryByText('1 items')).not.toBeInTheDocument()
  })

  it('keeps the plural for anything else, including none', () => {
    const { rerender } = render(<TransactionsTab model={modelFor([])} month="2025-01" />)
    expect(summary().getByText('0 items')).toBeInTheDocument()

    rerender(
      <TransactionsTab model={modelFor([makeTransaction({ id: 1 }), makeTransaction({ id: 2 })])} month="2025-01" />,
    )
    expect(summary().getByText('2 items')).toBeInTheDocument()
  })

  it('signs a net refund, so it does not read as spend', () => {
    // netSpendCents is expense minus refund; a lone refund goes negative, which used to
    // render as a plain positive amount — "166,44 €" — indistinguishable from having
    // spent it.
    render(
      <TransactionsTab
        model={modelFor([makeTransaction({ id: 1, type: 'refund', amountCents: 16_644 })])}
        month="2025-01"
      />,
    )

    expect(summary().getByText('−166,44 €')).toBeInTheDocument()
  })

  it('leaves a real net spend unsigned, as before', () => {
    // Guards the regression the sign fix could tip into the other direction:
    // `signed` unconditionally true would print "+343,05 €" for ordinary spend, the
    // exact mistake BudgetBar's own comment warns against for the same component.
    render(
      <TransactionsTab
        model={modelFor([makeTransaction({ id: 1, type: 'expense', amountCents: 34_305 })])}
        month="2025-01"
      />,
    )

    expect(summary().getByText('343,05 €')).toBeInTheDocument()
    expect(summary().queryByText('+343,05 €')).not.toBeInTheDocument()
    expect(summary().queryByText('−343,05 €')).not.toBeInTheDocument()
  })

  it('leaves an exact zero unsigned, expense and refund cancelling out', () => {
    // Money short-circuits cents===0 before it ever looks at `signed`, so this sits
    // right next to the boundary the new `state.totalCents < 0` check introduces.
    render(
      <TransactionsTab
        model={modelFor([
          makeTransaction({ id: 1, type: 'expense', amountCents: 10_000 }),
          makeTransaction({ id: 2, type: 'refund', amountCents: 10_000 }),
        ])}
        month="2025-01"
      />,
    )

    expect(summary().getByText('0,00 €')).toBeInTheDocument()
    expect(summary().queryByText('+0,00 €')).not.toBeInTheDocument()
    expect(summary().queryByText('−0,00 €')).not.toBeInTheDocument()
  })
})

const DEBIT: Account = { id: 1, name: 'Main Debit', kind: 'debit', settlement: 'immediate', active: true }
const CARD: Account = { id: 2, name: 'Iberia Icon', kind: 'credit', settlement: 'deferred', active: true }

/**
 * A paid June statement. A statement only becomes a row in the list once it is paid and
 * has a charge behind it, and the row sits on the day it was paid.
 */
function paidStatementModel(paidOn = '2026-06-15'): ExpenseModel {
  return modelFor(
    [
      makeTransaction({
        id: 1,
        accountId: 2,
        date: '2026-06-03',
        budgetMonth: '2026-06',
        amountCents: 137_345,
      }),
    ],
    {
      accounts: [DEBIT, CARD],
      accountStatements: [{ accountId: 2, yearMonth: '2026-06', paid: true, paidOn }],
    },
  )
}

async function openStatementSheet(actions = makeActions()) {
  const user = userEvent.setup()
  render(<TransactionsTab model={paidStatementModel()} month="2026-06" actions={actions} />)
  await user.click(screen.getByRole('button', { name: /Iberia Icon statement/ }))
  return { user, actions, sheet: screen.getByRole('dialog', { name: 'Iberia Icon statement' }) }
}

describe('TransactionsTab statement payments', () => {
  it('opens the sheet of the statement that was pressed, on the day it was paid', async () => {
    const { sheet } = await openStatementSheet()

    expect(within(sheet).getByText('June 2026')).toBeInTheDocument()
    expect(within(sheet).getByText('Paid')).toBeInTheDocument()
    expect(within(sheet).getByLabelText('Statement paid on')).toHaveValue('2026-06-15')
  })

  it('marks the statement due again and closes the sheet', async () => {
    const { user, actions, sheet } = await openStatementSheet()

    await user.click(within(sheet).getByRole('button', { name: 'Mark as due' }))

    expect(actions.setStatementPaid).toHaveBeenCalledWith(2, '2026-06', false, undefined)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('moves the payment to the date that was picked and keeps the sheet open', async () => {
    const { actions, sheet } = await openStatementSheet()

    fireEvent.change(within(sheet).getByLabelText('Statement paid on'), {
      target: { value: '2026-06-20' },
    })

    await waitFor(() => expect(actions.setStatementPaid).toHaveBeenCalledWith(2, '2026-06', true, '2026-06-20'))
    expect(sheet).toBeInTheDocument()
  })

  it('shows the new paid date once the save has changed the model', async () => {
    const user = userEvent.setup()
    const actions = makeActions()
    const { rerender } = render(<TransactionsTab model={paidStatementModel()} month="2026-06" actions={actions} />)
    await user.click(screen.getByRole('button', { name: /Iberia Icon statement/ }))

    rerender(<TransactionsTab model={paidStatementModel('2026-06-20')} month="2026-06" actions={actions} />)

    const sheet = screen.getByRole('dialog', { name: 'Iberia Icon statement' })
    expect(within(sheet).getByLabelText('Statement paid on')).toHaveValue('2026-06-20')
  })

  it('locks the sheet while the change is being saved', async () => {
    let finish!: () => void
    const actions = makeActions({
      setStatementPaid: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      ),
    })
    const { sheet } = await openStatementSheet(actions)
    const markDue = within(sheet).getByRole('button', { name: 'Mark as due' })

    fireEvent.change(within(sheet).getByLabelText('Statement paid on'), {
      target: { value: '2026-06-20' },
    })
    expect(markDue).toBeDisabled()

    finish()
    await waitFor(() => expect(markDue).toBeEnabled())
  })

  it('closes without saving anything', async () => {
    const { user, actions, sheet } = await openStatementSheet()

    await user.click(within(sheet).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(actions.setStatementPaid).not.toHaveBeenCalled()
  })
})

/** Flagged opens as a sheet from its button above the list. */
async function openFlagged(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Flagged, / }))
  return screen.getByRole('dialog', { name: 'Flagged' })
}

describe('TransactionsTab reimbursements', () => {
  const claim = () =>
    modelFor([makeTransaction({ id: 7, flagId: 1, amountCents: 10_000 })], {
      flags: [makeFlag({ id: 1, name: 'Work travel' })],
      accounts: [DEBIT],
      categories: [{ id: 1, name: 'Travel', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    })

  async function openSettleSheet(actions = makeActions()) {
    const user = userEvent.setup()
    render(<TransactionsTab model={claim()} month="2025-01" actions={actions} />)
    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Record reimbursement' }))
    return { user, actions, sheet: screen.getByRole('dialog', { name: 'Record reimbursement' }) }
  }

  it('records the payment against the claim from the Flagged card and closes', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
    })
    const { user, sheet } = await openSettleSheet(actions)

    await user.click(within(sheet).getByRole('button', { name: /^Record / }))

    await waitFor(() => expect(actions.updateTransactions).toHaveBeenCalledWith([7], { settledBy: 99, flagId: null }))
    expect(actions.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'refund', amountCents: 10_000 }),
      expect.stringMatching(/^[0-9a-f]{32}$/),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('stays open and says why when the payment could not be recorded', async () => {
    const actions = makeActions({
      createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 99 })),
      updateTransactions: vi.fn().mockRejectedValue(new ApiError('A line was deleted', 400)),
    })
    const { user, sheet } = await openSettleSheet(actions)

    await user.click(within(sheet).getByRole('button', { name: /^Record / }))

    expect(await within(sheet).findByRole('alert')).toHaveTextContent('A line was deleted. Nothing was recorded')
    expect(sheet).toBeInTheDocument()
  })

  it('closes without recording anything', async () => {
    const { user, actions, sheet } = await openSettleSheet()

    await user.click(within(sheet).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })
})

describe('TransactionsTab — clearing a flag', () => {
  const claim = () =>
    modelFor([makeTransaction({ id: 7, flagId: 1, amountCents: 10_000 })], {
      flags: [makeFlag({ id: 1, name: 'Work travel' })],
      accounts: [DEBIT],
      categories: [{ id: 1, name: 'Travel', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    })

  it('clears one transaction without opening the editor', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<TransactionsTab model={claim()} month="2025-01" actions={actions} />)

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear flag' }))

    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledWith(7, { flagId: null }))
  })

  it('asks before clearing every transaction in the group, and cancelling does nothing', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<TransactionsTab model={claim()} month="2025-01" actions={actions} />)

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear all in this group' }))
    const sheet = screen.getByRole('alertdialog')
    // The answer that takes the flags away is drawn as the delete question draws its own.
    expect(within(sheet).getByRole('button', { name: 'Clear all' }).className).toMatch(/confirmDestructive/)
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(actions.updateTransactions).not.toHaveBeenCalled()
  })

  it('clears every transaction in the group on confirm', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<TransactionsTab model={claim()} month="2025-01" actions={actions} />)

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear all in this group' }))
    const sheet = screen.getByRole('alertdialog')
    await user.click(within(sheet).getByRole('button', { name: 'Clear all' }))

    await waitFor(() => expect(actions.updateTransactions).toHaveBeenCalledWith([7], { flagId: null }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('toasts the failure instead of throwing when clearing one flag fails', async () => {
    const actions = makeActions()
    vi.mocked(actions.updateTransaction).mockRejectedValue(new Error('Offline'))
    const showToast = vi.fn()
    const user = userEvent.setup()
    render(
      <ToastContext.Provider value={{ showToast }}>
        <TransactionsTab model={claim()} month="2025-01" actions={actions} />
      </ToastContext.Provider>,
    )

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear flag' }))

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Offline', 'error'))
  })

  it('toasts a generic message when clearing the group fails without one', async () => {
    const actions = makeActions()
    vi.mocked(actions.updateTransactions).mockRejectedValue('not an Error instance')
    const showToast = vi.fn()
    const user = userEvent.setup()
    render(
      <ToastContext.Provider value={{ showToast }}>
        <TransactionsTab model={claim()} month="2025-01" actions={actions} />
      </ToastContext.Provider>,
    )

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear all in this group' }))
    const sheet = screen.getByRole('alertdialog')
    await user.click(within(sheet).getByRole('button', { name: 'Clear all' }))

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Could not clear the flag', 'error'))
  })

  it('clears every transaction in a group of more than one on confirm', async () => {
    const claimOfTwo = () =>
      modelFor(
        [
          makeTransaction({ id: 7, flagId: 1, amountCents: 10_000 }),
          makeTransaction({ id: 8, flagId: 1, amountCents: 5_000 }),
        ],
        {
          flags: [makeFlag({ id: 1, name: 'Work travel' })],
          accounts: [DEBIT],
          categories: [{ id: 1, name: 'Travel', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
        },
      )
    const actions = makeActions()
    const user = userEvent.setup()
    render(<TransactionsTab model={claimOfTwo()} month="2025-01" actions={actions} />)

    await openFlagged(user)
    await user.click(screen.getByRole('button', { name: 'Clear all in this group' }))
    const sheet = screen.getByRole('alertdialog')
    await user.click(within(sheet).getByRole('button', { name: 'Clear all' }))

    await waitFor(() => expect(actions.updateTransactions).toHaveBeenCalledWith([7, 8], { flagId: null }))
  })

  it('empties the Flagged card once the group it showed is actually cleared', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    const { rerender } = render(<TransactionsTab model={claim()} month="2025-01" actions={actions} />)
    await openFlagged(user)
    expect(screen.getByText('Work travel')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear flag' }))
    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledWith(7, { flagId: null }))

    // The component takes its data from props; this mirrors what the real app does
    // once the action above resolves and the dataset is reloaded without the flag.
    rerender(
      <TransactionsTab
        model={modelFor([makeTransaction({ id: 7, amountCents: 10_000 })], {
          flags: [makeFlag({ id: 1, name: 'Work travel' })],
          accounts: [DEBIT],
          categories: [{ id: 1, name: 'Travel', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
        })}
        month="2025-01"
        actions={actions}
      />,
    )

    expect(screen.queryByText('Work travel')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Flagged, / })).not.toBeInTheDocument()
  })
})

describe('TransactionsTab — the + on a day header', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T12:00:00'))
  })
  afterEach(() => vi.useRealTimers())

  it('files the new row under the month on screen, even when the date rule would pick another', () => {
    const actions = makeActions()
    // A budget that rolls over on the 25th: 1 November belongs to November by the date rule, but the
    // row is listed under December, where the owner is looking.
    const dataset = makeDataset({
      settings: { ...defaultExpenseSettings(), budgetRolloverDay: 25 },
      transactions: [makeTransaction({ id: 1, date: '2026-11-01', budgetMonth: '2026-12' })],
    })
    const model: ExpenseModel = { ...modelFor([]), dataset, lookup: buildLookup(dataset) }
    render(<TransactionsTab model={model} month="2026-12" actions={actions} />)

    fireEvent.click(screen.getByRole('button', { name: /^Add transaction on/ }))

    expect(actions.onAdd).toHaveBeenCalledWith({ date: '2026-11-01', budgetMonth: '2026-12', budgetMonthFixed: true })
  })
})

describe('TransactionsTab — keyboard focus', () => {
  it('keeps focus clear of its sticky bars while it is on screen, and puts the page back after', () => {
    const { unmount } = render(<TransactionsTab model={modelFor([makeTransaction({ id: 1 })])} month="2025-01" />)

    expect(document.documentElement.style.scrollPaddingTop).not.toBe('')

    unmount()
    expect(document.documentElement.style.scrollPaddingTop).toBe('')
  })
})

describe('TransactionsTab upcoming charges', () => {
  /** Gym, on the 20th from January to September; the next charge is on 20 October. */
  const gym = Array.from({ length: 9 }, (_, i) =>
    makeTransaction({
      id: i + 1,
      description: 'Gym',
      date: `2026-${String(i + 1).padStart(2, '0')}-20`,
      budgetMonth: `2026-${String(i + 1).padStart(2, '0')}`,
    }),
  )
  const months = ['2026-07', '2026-08', '2026-09', '2026-10']
  const modelWithGym = (): ExpenseModel => ({ ...modelFor(gym), months })

  beforeEach(() => {
    localStorage.clear()
    resetStoppedSuggestionsForTests()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T12:00:00'))
  })
  afterEach(() => vi.useRealTimers())

  it('offers the charge that is due, and adds it from the card', () => {
    const actions = makeActions()
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={actions} />)

    expect(screen.getByText('Upcoming')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add Gym' }))

    expect(actions.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Gym', date: '2026-10-20', budgetMonth: '2026-10' }),
    )
  })

  it('offers it again once the owner is back on the newest month from an older one', () => {
    const actions = makeActions()
    const { rerender } = render(<TransactionsTab model={modelWithGym()} month="2026-08" actions={actions} />)
    expect(screen.queryByText('Upcoming')).not.toBeInTheDocument()

    rerender(<TransactionsTab model={modelWithGym()} month="2026-10" actions={actions} />)
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
  })

  /** A monthly charge on `day` from January for `count` months, booked `offset` budget months after its own. */
  const monthlyOn = (
    description: string,
    day: number,
    count: number,
    offset = 0,
  ) =>
    Array.from({ length: count }, (_, i) => {
      const pad = (n: number) => String(n).padStart(2, '0')
      return makeTransaction({
        id: 100 + i,
        description,
        date: `2026-${pad(i + 1)}-${pad(day)}`,
        budgetMonth: `2026-${pad(i + 1 + offset)}`,
      })
    })
  const withRolloverDay = (
    transactions: ReturnType<typeof makeTransaction>[],
    budgetRolloverDay: number,
    lastMonth: number,
  ): ExpenseModel => ({
    ...modelFor(transactions, { settings: { ...makeDataset().settings, budgetRolloverDay } }),
    months: Array.from({ length: lastMonth }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
  })

  it('marks a charge that the add form files under another month than the one on screen', () => {
    // 20 Oct books to November for a month that starts on the 13th, whatever the series' own habit is.
    const actions = makeActions()
    render(<TransactionsTab model={withRolloverDay(gym, 13, 10)} month="2026-10" actions={actions} />)

    expect(screen.getByText('For Nov')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add Gym' }))
    expect(actions.onAdd).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-10-20', budgetMonth: '2026-11' }))
  })

  it('files a charge from the closed month under the open one, where the add form would', () => {
    // 5 Nov with a rollover day of 2 counts towards December, which is on screen; the series' own habit says November.
    vi.setSystemTime(new Date('2026-11-06T12:00:00'))
    const actions = makeActions()
    const model = withRolloverDay(monthlyOn('Delivery', 5, 10), 2, 12)
    render(<TransactionsTab model={model} month="2026-12" actions={actions} />)

    fireEvent.click(screen.getByRole('button', { name: 'Add Delivery' }))
    expect(actions.onAdd).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-11-05', budgetMonth: '2026-12' }))
    expect(screen.queryByText(/^For /)).not.toBeInTheDocument()
  })

  it('files a charge on the rollover day under the next month while the screen is on the closed one', () => {
    // 2 Dec with a rollover day of 2 counts towards January, which has no rows yet, so December is on screen.
    vi.setSystemTime(new Date('2026-12-02T12:00:00'))
    const actions = makeActions()
    const model = withRolloverDay(monthlyOn('Rent', 2, 11, 1), 2, 12)
    render(<TransactionsTab model={model} month="2026-12" actions={actions} />)

    expect(screen.getByText('For Jan')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add Rent' }))
    expect(actions.onAdd).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-12-02', budgetMonth: '2027-01' }))
  })

  it('is not there in read-only mode, where nothing could be added', () => {
    render(<TransactionsTab model={modelWithGym()} month="2026-10" />)

    expect(screen.queryByText('Upcoming')).not.toBeInTheDocument()
  })

  it('goes once the charge is logged', () => {
    const actions = makeActions()
    const { rerender } = render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={actions} />)
    expect(screen.getByText('Upcoming')).toBeInTheDocument()

    const logged = [...gym, makeTransaction({ id: 30, description: 'Gym', date: '2026-10-19', budgetMonth: '2026-10' })]
    rerender(<TransactionsTab model={{ ...modelFor(logged), months }} month="2026-10" actions={actions} />)
    expect(screen.queryByText('Upcoming')).not.toBeInTheDocument()
  })

  it('is the first group of the list, under the bar with the count and net spend', () => {
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    const bar = document.getElementById(RESULTS_ANCHOR_ID)!
    const group = screen.getByRole('region', { name: 'Upcoming' })
    expect(bar.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the charges a search matches, as it shows the payments it matches', () => {
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    fireEvent.change(screen.getByPlaceholderText(/Description, notes or amount/), { target: { value: 'Gy' } })
    expect(screen.getByRole('button', { name: 'Add Gym' })).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(/Description, notes or amount/), { target: { value: 'Rent' } })
    expect(screen.queryByRole('region', { name: 'Upcoming' })).not.toBeInTheDocument()
  })

  it('stays out while other filters are on, with a line saying the charges are due', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.click(within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('radio', { name: 'All' }))

    expect(screen.queryByRole('region', { name: 'Upcoming' })).not.toBeInTheDocument()
    expect(screen.getByText('1 charge due, hidden while filters are on.')).toBeInTheDocument()
  })

  it('holds the first day heading in the page, which keeps a focused row clear of the pinned bar', () => {
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    const first = document.querySelector('[data-day-header]')
    expect(screen.getByRole('region', { name: 'Upcoming' })).toContainElement(first as HTMLElement)
    expect(first).toHaveTextContent('Upcoming')
  })

  it('lets a swipe uncover Dismiss and Stop on a phone', () => {
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList)
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    const slide = screen.getByRole('region', { name: 'Upcoming' }).querySelector<HTMLElement>('[class*="swipeSlide"]')!
    const touch = (
      type: string,
      x: number,
    ) => {
      const event = new Event(type, { bubbles: true })
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: 0 }] })
      fireEvent(slide, event)
    }
    touch('touchstart', 300)
    touch('touchmove', 100)
    touch('touchend', 0)

    expect(screen.getByRole('button', { name: 'Stop suggesting Gym' })).toBeInTheDocument()
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList)
  })

  it('is never selected, and the count and net spend leave it out', () => {
    render(<TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />)
    expect(summary().getByText('0 items')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    const group = screen.getByRole('region', { name: 'Upcoming' })
    expect(within(group).queryByRole('checkbox')).toBeNull()
  })

  it('stops suggesting a series on the spot, and brings it back with the Undo', () => {
    const showToast = vi.fn<ToastApi['showToast']>()
    render(
      <ToastContext.Provider value={{ showToast }}>
        <TransactionsTab model={modelWithGym()} month="2026-10" actions={makeActions()} />
      </ToastContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /^.?Gym/ }))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Gym' })).getByRole('button', { name: 'Stop suggesting' }),
    )
    expect(screen.queryByText('Upcoming')).not.toBeInTheDocument()
    expect(showToast).toHaveBeenCalledWith('Stopped suggesting Gym', 'info', expect.objectContaining({ label: 'Undo' }))

    act(() => showToast.mock.calls[0]![2]!.onAction())
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
  })
})

describe('TransactionsTab — the budget month on a row', () => {
  const ledger = [
    makeTransaction({ id: 1, description: 'In January', date: '2025-01-10', budgetMonth: '2025-01' }),
    makeTransaction({ id: 2, description: 'Counted in January', date: '2024-12-30', budgetMonth: '2025-01' }),
    makeTransaction({ id: 3, description: 'In December', date: '2024-12-12', budgetMonth: '2024-12' }),
  ]

  it('shows no month on rows of the budget month on screen, a row dated in the month before included', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    expect(screen.queryByText('In December')).toBeNull()
    expect(screen.getByText('Counted in January')).toBeInTheDocument()
    expect(screen.queryByText("Jan '25")).toBeNull()
  })

  it('shows none on a January that starts on 24 December, its eight December days included', () => {
    const december = [24, 25, 26, 27, 28, 29, 30, 31].map((day) =>
      makeTransaction({ id: day, description: `December ${day}`, date: `2026-12-${day}`, budgetMonth: '2027-01' }),
    )
    const january = makeTransaction({ id: 40, description: 'January 5', date: '2027-01-05', budgetMonth: '2027-01' })
    const model = modelFor([...december, january], { settings: { ...makeDataset().settings, budgetRolloverDay: 24 } })
    render(<TransactionsTab model={model} month="2027-01" />)
    expect(screen.getByText('December 24')).toBeInTheDocument()
    expect(screen.getByText('December 31')).toBeInTheDocument()
    expect(screen.queryByText("Jan '27")).toBeNull()
    expect(summary().getByText('9 items')).toBeInTheDocument()
  })

  it('shows it on every row once the dates are widened past the month', async () => {
    const user = userEvent.setup()
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.click(within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('radio', { name: 'All' }))
    await waitFor(() => expect(screen.getByText('In December')).toBeInTheDocument())
    expect(screen.getAllByText("Jan '25")).toHaveLength(2)
    expect(screen.getByText("Dec '24")).toBeInTheDocument()
  })

  it('keeps a tag on every row of a search across all dates', async () => {
    const user = userEvent.setup()
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.click(within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('radio', { name: 'All' }))
    await waitFor(() => expect(screen.getByText('In December')).toBeInTheDocument())
    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), { target: { value: 'in' } })
    await waitFor(() => expect(summary().getByText('3 items')).toBeInTheDocument())
    expect(screen.getByText('Counted in January').closest('button')).toHaveTextContent("Jan '25")
    expect(screen.getByText('In December').closest('button')).toHaveTextContent("Dec '24")
  })

  it('goes by the month on screen in select mode too', async () => {
    const user = userEvent.setup()
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" actions={makeActions()} />)
    await user.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Counted in January')).toBeInTheDocument()
    expect(screen.queryByText("Jan '25")).toBeNull()
  })
})

describe('TransactionsTab — the search line', () => {
  const ledger = [makeTransaction({ id: 1, description: 'Rent', date: '2025-01-10', budgetMonth: '2025-01' })]

  it('clears what was typed with the button that shows once something is', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    const search = screen.getByRole('textbox', { name: 'Search transactions' })
    expect(search).toHaveAttribute('placeholder', 'Description, notes or amount')
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    fireEvent.change(search, { target: { value: 'Re' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(search).toHaveValue('')
  })

  it('draws the glass inside the field, before the hint, and hides it from screen readers', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    const search = screen.getByRole('textbox', { name: 'Search transactions' })
    const glass = search.parentElement!.querySelector('svg')
    expect(glass).toHaveClass(styles.searchIcon!)
    expect(glass).toHaveAttribute('aria-hidden', 'true')
    expect(glass!.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('gives the Filters button’s word the class that lets a narrow bar read it out only', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    expect(summary().getByText('Filters')).toHaveClass(styles.filterToggleText!)
  })

  it('keeps "Net spend" and its figure as items of their own beside the count, so the label can stand over it', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" />)
    const label = summary().getByText('Net spend')
    expect(label).toHaveClass(styles.resultLabel!)
    expect(label.parentElement).toHaveClass(styles.resultStats!)
    expect(label.nextElementSibling).toHaveClass(styles.resultAmount!)
  })

  it('keeps Select off the search line, with nothing flagged and no plans beside it', () => {
    render(<TransactionsTab model={modelFor(ledger)} month="2025-01" actions={makeActions()} />)
    expect(screen.queryByRole('button', { name: /^Flagged/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Plans' })).toBeNull()
    const select = screen.getByRole('button', { name: 'Select' })
    const search = screen.getByPlaceholderText('Description, notes or amount')
    expect(search.parentElement).not.toContainElement(select)
    expect(search.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
