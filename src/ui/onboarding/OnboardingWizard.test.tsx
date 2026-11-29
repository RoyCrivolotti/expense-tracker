import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ExpenseDataSource } from '#src/data/dataSource.ts'
import type { Account, ExpenseDataset } from '#src/types.ts'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import { OnboardingWizard } from './OnboardingWizard'

function datasetWith(overrides: Partial<ExpenseDataset> = {}): ExpenseDataset {
  return {
    flags: [],
    labels: [],
    attachments: [],
    categories: [],
    accounts: [],
    transactions: [],
    accountStatements: [],
    cashActuals: [],
    goalScenarios: [],
    installmentPlans: [],
    wealthAccounts: [],
    wealthCheckins: [],
    settings: defaultExpenseSettings(),
    ...overrides,
  }
}

function noopSource(): ExpenseDataSource {
  return {
    canWrite: true,
    load: vi.fn(),
    createCategory: vi.fn(),
    createAccount: vi.fn(),
    updateSettings: vi.fn(),
  }
}

function goToStep(targetStep: number) {
  for (let i = 0; i < targetStep; i++) {
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  }
}

describe('OnboardingWizard', () => {
  it('has three pages, the first being the welcome with the money choices', () => {
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={datasetWith()}
        applyPatch={vi.fn()}
        firstRun
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Welcome' })).toBeInTheDocument()
    expect(screen.getByLabelText('Currency')).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })

  it('on a re-run, the first page is not a welcome and does not promise a first payment', () => {
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={datasetWith()}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Setup' })).toBeInTheDocument()
    expect(screen.queryByText(/first payment/)).toBeNull()
  })

  it('on a first run, says the ledger is private and that a first payment comes next', () => {
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={datasetWith()}
        applyPatch={vi.fn()}
        firstRun
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.getByText(/then you add your first payment/)).toBeInTheDocument()
  })

  it('carries a number format picked under "Change" through to the saved settings', async () => {
    const updateSettings = vi.fn().mockResolvedValue(defaultExpenseSettings())
    const source: ExpenseDataSource = {
      ...noopSource(),
      createCategory: vi
        .fn()
        .mockResolvedValue({ id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true }),
      createAccount: vi
        .fn()
        .mockResolvedValue({ id: 2, name: 'Main account', kind: 'debit', settlement: 'immediate', active: true }),
      updateSettings,
    }
    const onDone = vi.fn()
    render(
      <OnboardingWizard
        source={source}
        dataset={datasetWith()}
        applyPatch={vi.fn()}
        firstRun
        onDone={onDone}
        onSkip={vi.fn()}
      />,
    )
    const before = screen.getByText(/^(\d|[^\d\s]).*[,.]\d\d/, { selector: 'strong' }).textContent
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.change(screen.getByLabelText('Number format'), { target: { value: 'en-US' } })
    expect(screen.getByText(/^(\d|[^\d\s]).*[,.]\d\d/, { selector: 'strong' }).textContent).not.toBe(before)
    goToStep(2)
    fireEvent.click(screen.getByText('Finish setup'))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ numberLocale: 'en-US' }))
  })

  it('on a first run, Finish applies the setup at once without asking', async () => {
    const onDone = vi.fn()
    const source: ExpenseDataSource = {
      ...noopSource(),
      createCategory: vi
        .fn()
        .mockResolvedValue({ id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true }),
      createAccount: vi
        .fn()
        .mockResolvedValue({ id: 2, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true }),
      updateSettings: vi.fn().mockResolvedValue(defaultExpenseSettings()),
    }
    render(
      <OnboardingWizard
        source={source}
        dataset={datasetWith()}
        applyPatch={vi.fn()}
        firstRun
        onDone={onDone}
        onSkip={vi.fn()}
      />,
    )
    goToStep(2)
    fireEvent.click(screen.getByText('Finish setup'))
    expect(screen.queryByText('Apply these changes?')).toBeNull()
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('on a re-run, Finish still shows what will be added and waits for a yes', () => {
    const onDone = vi.fn()
    const dataset = datasetWith({
      categories: [{ id: 1, name: 'Existing', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
      accounts: [{ id: 1, name: 'Existing', kind: 'debit', settlement: 'immediate', active: true }],
    })
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={onDone}
        onSkip={vi.fn()}
      />,
    )
    goToStep(2)
    fireEvent.click(screen.getByText('Finish setup'))
    expect(screen.getByText('Apply these changes?')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it("seeds the Money step from the tenant's real settings instead of hardcoded defaults", () => {
    const dataset = datasetWith({
      settings: {
        ...defaultExpenseSettings(),
        currencyCode: 'USD',
        numberLocale: 'en-US',
        budgetRolloverDay: 13,
      },
    })
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    goToStep(0)
    expect(screen.getByLabelText('Currency')).toHaveValue('USD')
    expect(screen.queryByLabelText('Number format')).toBeNull()
    expect(screen.getByText('$1,234.56')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByLabelText('Number format')).toHaveValue('en-US')
    expect(screen.getByLabelText('My month starts on day')).toHaveValue(13)
  })

  it('moves focus to the new step heading on Continue, so screen readers announce the step change', () => {
    const dataset = datasetWith()
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('Continue'))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'What do you spend on?' }))

    fireEvent.click(screen.getByText('Continue'))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Where do you pay from?' }))
  })

  describe('categories step on re-entry (tenant already has categories)', () => {
    it('starts every preset unchecked, and allows Continue with zero selected', () => {
      const dataset = datasetWith({
        categories: [{ id: 1, name: 'Existing', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
      })
      render(
        <OnboardingWizard
          source={noopSource()}
          dataset={dataset}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(1)
      for (const checkbox of screen.getAllByRole('checkbox')) {
        expect(checkbox).not.toBeChecked()
      }
      expect(screen.getByText('No new categories will be added — Continue to accounts and settings.')).toBeTruthy()
      expect(screen.getByText('Continue')).not.toBeDisabled()
    })

    it('checking a preset on re-entry still works normally', () => {
      const dataset = datasetWith({
        categories: [{ id: 1, name: 'Existing', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
      })
      render(
        <OnboardingWizard
          source={noopSource()}
          dataset={dataset}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(1)
      fireEvent.click(screen.getAllByRole('checkbox')[0]!)
      expect(screen.queryByText('No new categories will be added — Continue to accounts and settings.')).toBeNull()
      expect(screen.getByText('Continue')).not.toBeDisabled()
    })
  })

  it('first run: Continue stays disabled if every preset category gets unchecked', () => {
    const dataset = datasetWith()
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    goToStep(1)
    expect(screen.getByText('Continue')).not.toBeDisabled()
    for (const checkbox of screen.getAllByRole('checkbox')) {
      fireEvent.click(checkbox)
    }
    expect(screen.getByText('Select at least one category, or skip setup.')).toBeTruthy()
    expect(screen.getByText('Continue')).toBeDisabled()
  })

  describe('re-entry (tenant already has accounts)', () => {
    const existingAccount: Account = { id: 1, name: 'Existing', kind: 'debit', settlement: 'immediate', active: true }

    it('can finish without a debit name when the opt-in checkbox stays off', () => {
      const dataset = datasetWith({ accounts: [existingAccount] })
      render(
        <OnboardingWizard
          source={noopSource()}
          dataset={dataset}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      expect(screen.queryByLabelText('Main account')).toBeNull()
      expect(screen.getByText('Finish setup')).not.toBeDisabled()
    })

    it('requires a debit name once the opt-in checkbox is checked', () => {
      const dataset = datasetWith({ accounts: [existingAccount] })
      render(
        <OnboardingWizard
          source={noopSource()}
          dataset={dataset}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByLabelText('Add another debit account'))
      const nameInput = screen.getByLabelText('Main account')
      fireEvent.change(nameInput, { target: { value: '' } })
      expect(screen.getByText('Finish setup')).toBeDisabled()
      fireEvent.change(nameInput, { target: { value: 'Second debit' } })
      expect(screen.getByText('Finish setup')).not.toBeDisabled()
    })
  })

  it('requires a credit card name once "Add a credit card" is checked, so Finish never silently drops it', () => {
    const dataset = datasetWith({
      accounts: [{ id: 1, name: 'Existing', kind: 'debit', settlement: 'immediate', active: true }],
    })
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    goToStep(2)
    fireEvent.click(screen.getByLabelText('I also pay with a credit card that is charged once a month'))
    const nameInput = screen.getByLabelText('Credit card name')
    fireEvent.change(nameInput, { target: { value: '' } })
    expect(screen.getByText('Finish setup')).toBeDisabled()
    fireEvent.change(nameInput, { target: { value: 'Visa' } })
    expect(screen.getByText('Finish setup')).not.toBeDisabled()
  })

  it('re-entry: a debit name becomes required again if every account gets deleted elsewhere mid-wizard', async () => {
    const existingAccount: Account = { id: 1, name: 'Existing', kind: 'debit', settlement: 'immediate', active: true }
    const createAccount = vi
      .fn()
      .mockResolvedValue({ id: 2, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true })
    const source: ExpenseDataSource = {
      canWrite: true,
      load: vi.fn(),
      createCategory: vi
        .fn()
        .mockResolvedValue({ id: 1, name: 'x', monthlyBudgetCents: 0, sortOrder: 0, active: true }),
      createAccount,
      updateSettings: vi.fn().mockResolvedValue(defaultExpenseSettings()),
    }
    const { rerender } = render(
      <OnboardingWizard
        source={source}
        dataset={datasetWith({ accounts: [existingAccount] })}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    goToStep(2)
    // Re-entry with an existing account: opt-in checkbox off, no name required.
    expect(screen.queryByLabelText('Main account')).toBeNull()
    expect(screen.getByText('Finish setup')).not.toBeDisabled()

    // The account gets deleted elsewhere (another tab, or via Settings) while this
    // wizard is still open — `dataset` is a live prop, so this simulates that.
    rerender(
      <OnboardingWizard
        source={source}
        dataset={datasetWith({ accounts: [] })}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )

    // A debit is mandatory again now that there are zero accounts, regardless of the
    // (now-hidden) opt-in checkbox's last value.
    expect(screen.getByLabelText('Main account')).toHaveValue('Main account')
    expect(screen.getByText('Finish setup')).not.toBeDisabled()

    fireEvent.click(screen.getByText('Finish setup'))
    fireEvent.click(screen.getByText('Apply'))
    await waitFor(() => expect(createAccount).toHaveBeenCalledTimes(1))
  })

  it('first run (no accounts yet) requires a debit name to finish', () => {
    const dataset = datasetWith()
    render(
      <OnboardingWizard
        source={noopSource()}
        dataset={dataset}
        applyPatch={vi.fn()}
        firstRun={false}
        onDone={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    goToStep(2)
    const nameInput = screen.getByLabelText('Main account')
    fireEvent.change(nameInput, { target: { value: '' } })
    expect(screen.getByText('Finish setup')).toBeDisabled()
  })

  describe('confirmation popup on Finish setup', () => {
    function sourceWithAccountAndSettings() {
      const createCategory = vi
        .fn()
        .mockResolvedValue({ id: 1, name: 'Groceries', monthlyBudgetCents: 30000, sortOrder: 0, active: true })
      const createAccount = vi
        .fn()
        .mockResolvedValue({ id: 2, name: 'Main debit', kind: 'debit', settlement: 'immediate', active: true })
      const updateSettings = vi.fn().mockResolvedValue(defaultExpenseSettings())
      const source: ExpenseDataSource = {
        canWrite: true,
        load: vi.fn(),
        createCategory,
        createAccount,
        updateSettings,
      }
      return { source, createCategory, createAccount, updateSettings }
    }

    it('clicking Finish setup shows a confirmation popup listing what will be created, instead of finishing immediately', () => {
      const { source, createAccount } = sourceWithAccountAndSettings()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      expect(screen.getByText('Apply these changes?')).toBeTruthy()
      // All default presets are selected, and the default debit account is named.
      expect(screen.getByText(/new categories:/)).toBeTruthy()
      expect(screen.getByText('1 new account: Main account')).toBeTruthy()
      expect(
        screen.getByText(
          "This adds to what you already have — it doesn't check for or merge duplicate categories or accounts.",
        ),
      ).toBeTruthy()
      expect(createAccount).not.toHaveBeenCalled()
    })

    it('Cancel closes the popup without applying anything or losing wizard state', () => {
      const { source, createCategory, createAccount } = sourceWithAccountAndSettings()
      const onDone = vi.fn()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={onDone}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      fireEvent.click(screen.getByText('Cancel'))
      expect(screen.queryByText('Apply these changes?')).toBeNull()
      expect(createCategory).not.toHaveBeenCalled()
      expect(createAccount).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
      // Wizard state survived: still on the Accounts step (nav back to it still works)
      // with its default debit name intact — Cancel didn't reset the draft.
      expect(screen.getByLabelText('Main account')).toHaveValue('Main account')
      expect(screen.getByText('Back')).toBeTruthy()
    })

    it('confirming applies the setup and calls onDone', async () => {
      const { source, createCategory, createAccount, updateSettings } = sourceWithAccountAndSettings()
      const onDone = vi.fn()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={onDone}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      fireEvent.click(screen.getByText('Apply'))
      await waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(createCategory).toHaveBeenCalled()
      expect(createAccount).toHaveBeenCalledTimes(1)
      expect(updateSettings).toHaveBeenCalled()
    })

    it('Escape while the popup is open closes only the popup, not the whole wizard', () => {
      const { source } = sourceWithAccountAndSettings()
      const onSkip = vi.fn()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={onSkip}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByText('Apply these changes?')).toBeNull()
      expect(onSkip).not.toHaveBeenCalled()
      // Wizard itself is still open.
      expect(screen.getByText('Finish setup')).toBeTruthy()
    })

    it('Tab from the last button in the popup cycles within the popup, not out to wizard controls behind it', () => {
      const { source } = sourceWithAccountAndSettings()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      const applyBtn = screen.getByText('Apply')
      const cancelBtn = screen.getByText('Cancel')
      applyBtn.focus()
      expect(document.activeElement).toBe(applyBtn)

      fireEvent.keyDown(document, { key: 'Tab' })

      // Wraps to the popup's own first control (Cancel) — not the wizard's Close button,
      // Back, Continue, or Skip, which sit earlier in the underlying document order.
      expect(document.activeElement).toBe(cancelBtn)
    })

    it('Back while the popup is open closes it and returns to the previous step', () => {
      const { source } = sourceWithAccountAndSettings()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={vi.fn()}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      fireEvent.click(screen.getByText('Back'))
      expect(screen.queryByText('Apply these changes?')).toBeNull()
      // Back from Accounts (step 3) lands on Categories (step 2).
      expect(screen.getByText('What do you spend on?')).toBeTruthy()
    })

    it('clicking Apply twice in a row only runs setup once', async () => {
      const { source, createAccount } = sourceWithAccountAndSettings()
      const onDone = vi.fn()
      render(
        <OnboardingWizard
          source={source}
          dataset={datasetWith()}
          applyPatch={vi.fn()}
          firstRun={false}
          onDone={onDone}
          onSkip={vi.fn()}
        />,
      )
      goToStep(2)
      fireEvent.click(screen.getByText('Finish setup'))
      const apply = screen.getByText('Apply')
      fireEvent.click(apply)
      fireEvent.click(apply)
      await waitFor(() => expect(onDone).toHaveBeenCalled())
      expect(createAccount).toHaveBeenCalledTimes(1)
    })
  })
})
