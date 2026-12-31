import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsTab } from './SettingsTab'
import { buildExpenseModel } from '../buildExpenseModel'
import { makeDataset } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { notSubscribed } from '#src/data/apiClient.ts'
import { resetStoppedSuggestionsForTests } from './stoppedSuggestions'

describe('SettingsTab', () => {
  it('saves the investments category and the default account through the actions', () => {
    const actions = makeActions()
    const model = buildExpenseModel(
      makeDataset({
        accounts: [
          { id: 1, name: 'Main', kind: 'debit', settlement: 'immediate', active: true },
          { id: 2, name: 'Card', kind: 'credit', settlement: 'deferred', active: true },
        ],
        categories: [
          { id: 5, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true },
          { id: 6, name: 'ETFs', monthlyBudgetCents: 0, sortOrder: 1, active: true },
        ],
      }),
    )
    render(<SettingsTab model={model} month="2026-09" actions={actions} theme="dark" onThemeChange={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Category for investments'), { target: { value: '6' } })
    expect(actions.updateSettings).toHaveBeenLastCalledWith({ investmentCategoryId: 6 })
    fireEvent.change(screen.getByLabelText('Default account'), { target: { value: '2' } })
    expect(actions.updateSettings).toHaveBeenLastCalledWith({ defaultAccountId: 2 })
  })

  it('takes up a refusal for want of a subscription from the money settings, which is said over the page', () => {
    // A refusal nobody takes up is an unhandled rejection in the browser: this one says whether it was taken up.
    let takenUp = false
    const refusal = {
      then(
        done: (value: unknown) => unknown,
        failed?: (error: unknown) => unknown,
      ) {
        takenUp = typeof failed === 'function'
        return Promise.reject(notSubscribed()).then(done, failed)
      },
    }
    const actions = makeActions({ updateSettings: vi.fn(() => refusal as unknown as Promise<void>) })
    render(
      <SettingsTab
        model={buildExpenseModel(makeDataset())}
        month="2026-09"
        actions={actions}
        theme="dark"
        onThemeChange={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'USD' } })

    expect(actions.updateSettings).toHaveBeenLastCalledWith({ currencyCode: 'USD' })
    expect(takenUp).toBe(true)
  })
})

describe('SettingsTab sections', () => {
  function renderSettings() {
    const model = buildExpenseModel(makeDataset())
    return render(
      <SettingsTab model={model} month="2026-09" actions={makeActions()} theme="dark" onThemeChange={vi.fn()} />,
    )
  }

  it('puts every title inside its own card, in every section', () => {
    renderSettings()

    for (const { name, titles } of [
      { name: 'Preferences', titles: ['Money & months', 'Expense reports', 'New transactions'] },
      { name: 'Setup', titles: ['Categories', 'Accounts', 'Flags', 'Labels', 'Opening balances', 'Card statements'] },
      { name: 'Data', titles: ['Export', 'Import'] },
    ]) {
      fireEvent.click(screen.getByRole('tab', { name }))
      const headings = screen.getAllByRole('heading', { level: 2 })
      expect(headings.map((h) => h.textContent)).toEqual(expect.arrayContaining(titles))
      const cards = headings.map((h) => h.closest('section'))
      expect(cards).not.toContain(null)
      expect(new Set(cards).size).toBe(headings.length)
    }
  })

  it('offers Preferences, Setup, Account, Capture and Data as tabs over one panel, opening on Preferences', () => {
    renderSettings()

    expect(screen.getByRole('tablist', { name: 'Settings section' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Preferences',
      'Setup',
      'Account',
      'Capture',
      'Data',
    ])
    expect(screen.getByRole('tab', { name: 'Preferences' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Preferences')
    expect(screen.getByLabelText('Default account')).toBeInTheDocument()
  })

  it('tells on the Account tab which build runs', () => {
    renderSettings()

    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))

    expect(screen.getByText('About this app')).toBeInTheDocument()
    expect(screen.getByText('Version').nextElementSibling).toHaveTextContent(/\S/)
  })

  it('keeps the capture cards on their own tab, off the Account one', async () => {
    renderSettings()

    fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
    expect(screen.getByText('About this app')).toBeInTheDocument()
    expect(screen.queryByText('Set up capture')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Capture' }))
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Capture')
    for (const title of [
      'Set up capture',
      'Capture key',
      'Notifications',
      'Linked numbers',
      'Muted pushes',
      'Capture diagnostics',
    ]) {
      // The setup steps name the key as well, once they are drawn, so a title may be on the page more than once.
      expect((await screen.findAllByText(title)).length).toBeGreaterThan(0)
    }
    expect(screen.queryByText('About this app')).not.toBeInTheDocument()
  })

  it('swaps the panel for the section that is tapped', () => {
    renderSettings()

    fireEvent.click(screen.getByRole('tab', { name: 'Data' }))

    expect(screen.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Data')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Export')
    expect(screen.queryByLabelText('Default account')).not.toBeInTheDocument()
  })
})

describe('SettingsTab stopped suggestions', () => {
  beforeEach(() => {
    localStorage.clear()
    resetStoppedSuggestionsForTests()
    localStorage.setItem(
      'expense:stopped-recurring',
      JSON.stringify({ 'gym|1|1|expense': { after: '2026-08-24', label: 'Gym' } }),
    )
  })

  const render_ = (actions: ReturnType<typeof makeActions> | undefined) =>
    render(
      <SettingsTab
        model={buildExpenseModel(makeDataset())}
        month="2026-09"
        actions={actions}
        theme="dark"
        onThemeChange={vi.fn()}
      />,
    )

  it('lists them under Preferences', () => {
    render_(makeActions())
    expect(screen.getByText('Suggestions you stopped')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Suggest Gym again' })).toBeInTheDocument()
  })

  it('does not list them where the card is not offered, in read-only mode', () => {
    render_(undefined)
    expect(screen.queryByText('Suggestions you stopped')).not.toBeInTheDocument()
  })
})

describe('SettingsTab setup lists, read-only', () => {
  const view = (dataset: Parameters<typeof buildExpenseModel>[0]) =>
    render(
      <SettingsTab
        model={buildExpenseModel(dataset)}
        month="2026-09"
        actions={undefined}
        entry="setup"
        theme="dark"
        onThemeChange={vi.fn()}
      />,
    )

  it('says the lists are empty without telling a viewer to add anything', () => {
    view(makeDataset({ categories: [], accounts: [] }))
    expect(screen.getByText('No categories yet.')).toBeInTheDocument()
    expect(screen.getByText('No accounts yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Add/)).not.toBeInTheDocument()
  })

  it('says no categories when the only ones have no budget, since the list shows none', () => {
    view(makeDataset({ categories: [{ id: 1, name: 'Misc', monthlyBudgetCents: 0, sortOrder: 0, active: true }] }))
    expect(screen.getByText('No categories yet.')).toBeInTheDocument()
  })

  it('lists a category that has a budget, with no empty line', () => {
    view(
      makeDataset({ categories: [{ id: 1, name: 'Dining', monthlyBudgetCents: 30_000, sortOrder: 0, active: true }] }),
    )
    expect(screen.getByText('Dining')).toBeInTheDocument()
    expect(screen.queryByText('No categories yet.')).not.toBeInTheDocument()
  })

  it('shows no empty line when there are accounts', () => {
    view(
      makeDataset({ accounts: [{ id: 10, name: 'Checking', kind: 'debit', settlement: 'immediate', active: true }] }),
    )
    expect(screen.queryByText('No accounts yet.')).not.toBeInTheDocument()
  })
})
