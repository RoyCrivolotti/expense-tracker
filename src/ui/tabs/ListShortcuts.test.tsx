import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset, InstallmentPlan } from '#src/types.ts'
import { makeDataset, makeFlag, makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { buildLookup } from '../format'
import type { ExpenseModel } from '../expenseModel'
import { ReviewContext, type ReviewCore } from '../capture/reviewContext'
import { RESULTS_ANCHOR_ID } from './scrollToResults'
import { TransactionsTab } from './TransactionsTab'

// useIsMobile reads matchMedia, and jumping to the list scrolls, neither of which jsdom implements.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  })
})

const plan: InstallmentPlan = {
  id: 1,
  description: 'Phone',
  totalCount: 12,
  amountCents: 5_000,
  accountId: 1,
  categoryId: 1,
  type: 'expense',
  anchorBudgetMonth: '2030-01',
  startInstallmentIndex: 1,
  active: true,
}

function modelFor(overrides: Partial<ExpenseDataset> = {}): ExpenseModel {
  const dataset = makeDataset(overrides)
  return {
    dataset,
    lookup: buildLookup(dataset),
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: [],
  }
}

const flagged = () =>
  modelFor({
    flags: [makeFlag({ id: 1, name: 'Work travel' }), makeFlag({ id: 2, name: 'Tax deductible', sortOrder: 1 })],
    transactions: [
      makeTransaction({ id: 1, flagId: 1, description: 'Hotel' }),
      makeTransaction({ id: 2, flagId: 1, description: 'Taxi' }),
      makeTransaction({ id: 3, flagId: 2, description: 'Laptop' }),
    ],
  })

function renderTab(
  model: ExpenseModel,
  actions = makeActions(),
) {
  const user = userEvent.setup()
  render(<TransactionsTab model={model} month="2025-01" actions={actions} />)
  return { user, actions }
}

describe('Flagged and Plans beside the list', () => {
  it('counts on the Flagged button what the Flagged line counts in its sheet', async () => {
    const { user } = renderTab(flagged())
    await user.click(screen.getByRole('button', { name: 'Flagged, 3 items' }))
    const sheet = screen.getByRole('dialog', { name: 'Flagged' })
    expect(within(sheet).getByText('3 items across 2 flags')).toBeInTheDocument()
  })

  it('says item, not items, for one', () => {
    renderTab(modelFor({ flags: [makeFlag({ id: 1 })], transactions: [makeTransaction({ id: 1, flagId: 1 })] }))
    expect(screen.getByRole('button', { name: 'Flagged, 1 item' })).toHaveTextContent('Flagged · 1')
  })

  it('offers neither button with nothing flagged and no plan, nor to a viewer who cannot change anything', () => {
    renderTab(modelFor())
    expect(screen.queryByRole('button', { name: /^Flagged, / })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Plans' })).toBeNull()

    render(<TransactionsTab model={flagged()} month="2025-01" />)
    expect(screen.queryByRole('button', { name: /^Flagged, / })).toBeNull()
  })

  it('stands at the left of Filters and Select in the results bar, and opens its sheets outside it', async () => {
    const { user } = renderTab(modelFor({ ...flagged().dataset, installmentPlans: [plan] }))
    const bar = document.getElementById(RESULTS_ANCHOR_ID)!
    const names = () =>
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent)
    expect(names()).toEqual(['Flagged · 3', 'Plans', 'Filters', 'Select'])

    // The bar is a size container and pinned under the app header: a sheet inside it would be held to its box.
    await user.click(screen.getByRole('button', { name: 'Flagged, 3 items' }))
    expect(bar).not.toContainElement(screen.getByRole('dialog', { name: 'Flagged' }))
  })

  it('closes an open sheet when the app goes read-only, and does not open it again by itself', async () => {
    const user = userEvent.setup()
    const tab = (actions?: ReturnType<typeof makeActions>) => (
      <TransactionsTab model={flagged()} month="2025-01" {...(actions ? { actions } : {})} />
    )
    const view = render(tab(makeActions()))
    await user.click(screen.getByRole('button', { name: /^Flagged, / }))
    view.rerender(tab())
    expect(screen.queryByRole('dialog')).toBeNull()

    view.rerender(tab(makeActions()))
    expect(screen.getByRole('button', { name: /^Flagged, / })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the sheet, filters the list to the flag and widens its dates when asked to filter', async () => {
    const { user } = renderTab(flagged())
    await user.click(screen.getByRole('button', { name: /^Flagged, / }))
    const sheet = screen.getByRole('dialog', { name: 'Flagged' })
    await user.click(within(sheet).getAllByRole('button', { name: 'Filter by flag' })[0]!)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(/Dates: all/)).toBeInTheDocument()
    expect(screen.getByText(/Flag: Work travel/)).toBeInTheDocument()
  })

  it('gives way to the flag manager rather than opening it over the sheet', async () => {
    const { user } = renderTab(flagged())
    await user.click(screen.getByRole('button', { name: /^Flagged, / }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Flagged' })).getByRole('button', { name: 'Manage flags' }),
    )

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Flagged' })).not.toBeInTheDocument())
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('opens a flagged payment for editing and stays open under it', async () => {
    const { user, actions } = renderTab(flagged())
    await user.click(screen.getByRole('button', { name: /^Flagged, / }))
    const sheet = screen.getByRole('dialog', { name: 'Flagged' })
    await user.click(within(sheet).getByText('Laptop'))

    expect(actions.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }))
    expect(sheet).toBeInTheDocument()
  })

  it('opens Plans with the card it replaces, and gives way to the plans manager', async () => {
    const { user } = renderTab(modelFor({ installmentPlans: [plan] }))
    expect(screen.queryByRole('button', { name: /^Flagged, / })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Plans' }))
    const sheet = screen.getByRole('dialog', { name: 'Plans' })
    expect(within(sheet).getByText('Nothing scheduled this month.')).toBeInTheDocument()

    await user.click(within(sheet).getByRole('button', { name: 'Manage plans' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plans' })).not.toBeInTheDocument())
    expect(screen.getByRole('dialog', { name: 'Installment plans' })).toBeInTheDocument()
  })

  describe('after the sheet hands over', () => {
    it('closes before the expense report opens, so two never share the keyboard', async () => {
      const { user } = renderTab(flagged())
      await user.click(screen.getByRole('button', { name: /^Flagged, / }))
      const sheet = screen.getByRole('dialog', { name: 'Flagged' })
      await user.click(within(sheet).getAllByRole('button', { name: 'Expense report' })[0]!)

      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Flagged' })).not.toBeInTheDocument())
      expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
    })

    it('gives the keyboard back to the Flagged button once the report closes', async () => {
      const { user } = renderTab(flagged())
      await user.click(screen.getByRole('button', { name: /^Flagged, / }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Flagged' })).getAllByRole('button', { name: 'Expense report' })[0]!,
      )
      await user.click(screen.getByRole('button', { name: 'Back' }))

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument())
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Flagged, / }))
    })

    it('gives the keyboard back to the Flagged button once the flag manager closes', async () => {
      const { user } = renderTab(flagged())
      await user.click(screen.getByRole('button', { name: /^Flagged, / }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Flagged' })).getByRole('button', { name: 'Manage flags' }),
      )
      await user.keyboard('{Escape}')

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Flagged, / }))
    })

    it('gives the keyboard back to the Plans button once the plans manager closes', async () => {
      const { user } = renderTab(modelFor({ installmentPlans: [plan] }))
      await user.click(screen.getByRole('button', { name: 'Plans' }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Plans' })).getByRole('button', { name: 'Manage plans' }),
      )
      await user.keyboard('{Escape}')

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Plans' }))
    })

    it('stays open when one flag is cleared', async () => {
      const { user, actions } = renderTab(flagged())
      await user.click(screen.getByRole('button', { name: /^Flagged, / }))
      const sheet = screen.getByRole('dialog', { name: 'Flagged' })
      await user.click(within(sheet).getAllByRole('button', { name: 'Clear flag' })[0]!)

      expect(actions.updateTransaction).toHaveBeenCalledWith(expect.any(Number), { flagId: null })
      expect(sheet).toBeInTheDocument()
    })

    it('stands down while the edit form is over it: Escape is the form\u2019s', async () => {
      const user = userEvent.setup()
      const actions = makeActions()
      const tab = (formOpen: boolean) => (
        <ReviewContext.Provider value={{ formOpen } as ReviewCore}>
          <TransactionsTab model={flagged()} month="2025-01" actions={actions} />
        </ReviewContext.Provider>
      )
      const view = render(tab(false))
      await user.click(screen.getByRole('button', { name: /^Flagged, / }))
      view.rerender(tab(true))

      await user.keyboard('{Escape}')

      expect(screen.getByRole('dialog', { name: 'Flagged' })).toBeInTheDocument()
    })
  })
})
