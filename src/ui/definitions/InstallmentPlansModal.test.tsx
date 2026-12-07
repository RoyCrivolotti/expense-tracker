import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import type { ExpenseModel } from '../useExpenseData'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeDataset, makeLookup, makeTransaction } from '#src/testing/factories.ts'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { ToastContext } from '../hooks/useToast'
import { InstallmentPlansModal } from './InstallmentPlansModal'
import styles from './InstallmentPlansManager.module.css'

const basePlan: InstallmentPlan = {
  id: 1,
  description: 'Laptop, Boursorama',
  totalCount: 3,
  amountCents: 10_000,
  accountId: 1,
  categoryId: 1,
  type: 'expense',
  anchorBudgetMonth: '2026-01',
  startInstallmentIndex: 1,
  active: true,
}

function installment(
  index: number,
  overrides: Partial<Transaction> = {},
): Transaction {
  return makeTransaction({
    id: index,
    budgetMonth: `2026-0${index}`,
    planId: basePlan.id,
    installmentIndex: index,
    ...overrides,
  })
}

function modelWith(
  plans: InstallmentPlan[],
  transactions: Transaction[] = [],
): ExpenseModel {
  return {
    dataset: makeDataset({ installmentPlans: plans, transactions }),
    lookup: makeLookup(),
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: ['2026-01'],
  }
}

describe('InstallmentPlansModal', () => {
  it('shows an empty state when there are no plans', () => {
    render(<InstallmentPlansModal model={modelWith([])} actions={makeActions()} onClose={() => {}} />)
    expect(screen.getByText('No installment plans yet.')).toBeTruthy()
  })

  it('shows progress for a plan with some linked installments', () => {
    render(
      <InstallmentPlansModal
        model={modelWith([basePlan], [installment(1), installment(2)])}
        actions={makeActions()}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/2\/3 paid/)).toBeTruthy()
    expect(screen.getByText(/1 remaining/)).toBeTruthy()
    expect(screen.getByText(/Last payment Mar 2026/)).toBeTruthy()
  })

  it('does not append a forecast count when every logged installment has posted', () => {
    render(
      <InstallmentPlansModal
        model={modelWith([basePlan], [installment(1, { status: 'posted' })])}
        actions={makeActions()}
        onClose={() => {}}
      />,
    )
    expect(screen.queryByText(/forecast/)).toBeNull()
  })

  it('counts a logged installment that has not settled as forecast, not paid', () => {
    render(
      <InstallmentPlansModal
        model={modelWith([basePlan], [installment(1, { status: 'forecast' })])}
        actions={makeActions()}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/0\/3 paid · 1 forecast · 2 remaining/)).toBeTruthy()
  })

  it('fills the progress bar by paid installments only, not forecast ones', () => {
    const { container } = render(
      <InstallmentPlansModal
        model={modelWith([basePlan], [installment(1, { status: 'posted' }), installment(2, { status: 'forecast' })])}
        actions={makeActions()}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/1\/3 paid · 1 forecast · 1 remaining/)).toBeTruthy()
    const fill = container.querySelector(`.${styles.fill!}`) as HTMLElement
    expect(fill.style.width).toBe('33%')
  })

  it('never shows a negative paid count when a forecast charge has no installment number', () => {
    render(
      <InstallmentPlansModal
        model={modelWith(
          [basePlan],
          [makeTransaction({ id: 1, budgetMonth: '2026-01', planId: basePlan.id, status: 'forecast' })],
        )}
        actions={makeActions()}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/^0\/3 paid/)).toBeTruthy()
  })

  it('clicking Complete toggles the plan active flag off', async () => {
    const actions = makeActions()
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Complete' }))
    expect(actions.updateInstallmentPlan).toHaveBeenCalledWith(basePlan.id, { active: false })
  })

  it('clicking Reactivate on an inactive plan toggles it back on', async () => {
    const actions = makeActions()
    const inactivePlan = { ...basePlan, active: false }
    render(<InstallmentPlansModal model={modelWith([inactivePlan])} actions={actions} onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }))
    expect(actions.updateInstallmentPlan).toHaveBeenCalledWith(inactivePlan.id, { active: true })
  })

  it('renders an inactive plan with the inactive row style', () => {
    const inactivePlan = { ...basePlan, active: false }
    const { container } = render(
      <InstallmentPlansModal model={modelWith([inactivePlan])} actions={makeActions()} onClose={() => {}} />,
    )
    const row = container.getElementsByClassName(styles.planRow!)[0]!
    expect(row.className).toContain(styles.inactive!)
  })

  it('renders an active plan without the inactive row style', () => {
    const { container } = render(
      <InstallmentPlansModal model={modelWith([basePlan])} actions={makeActions()} onClose={() => {}} />,
    )
    const row = container.getElementsByClassName(styles.planRow!)[0]!
    expect(row.className).not.toContain(styles.inactive!)
  })

  it('closes just the anchor month popover on Escape, not the whole modal', async () => {
    const onClose = vi.fn()
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={makeActions()} onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anchor budget month' }))
    expect(screen.getByRole('dialog', { name: 'Choose a month' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Choose a month' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    // Still on the edit form, not bounced back to the plan list either.
    expect(screen.getByRole('button', { name: /Back to plans/ })).toBeInTheDocument()
  })
})

describe('InstallmentPlansModal — deleting a plan', () => {
  const question = () => screen.queryByRole('alertdialog', { name: 'Delete installment plan?' })
  const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

  it('asks first, naming the plan and saying its payments stay', () => {
    const actions = makeActions()
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />)
    ask()
    expect(question()).toHaveTextContent(
      '"Laptop, Boursorama" will be removed permanently. Its payments stay in your transactions.',
    )
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('deletes nothing when the question is cancelled', async () => {
    const actions = makeActions()
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />)
    ask()
    fireEvent.click(within(question()!).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('closes only the question on Escape, not the plans sheet', async () => {
    const actions = makeActions()
    const onClose = vi.fn()
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={onClose} />)
    ask()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(question()).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
    expect(actions.deleteInstallmentPlan).not.toHaveBeenCalled()
  })

  it('deletes the plan it asked about when confirmed', async () => {
    const actions = makeActions()
    const other = { ...basePlan, id: 2, description: 'Sofa' }
    render(<InstallmentPlansModal model={modelWith([basePlan, other])} actions={actions} onClose={() => {}} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]!)
    expect(question()).toHaveTextContent('"Sofa" will be removed permanently.')
    fireEvent.click(within(question()!).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(actions.deleteInstallmentPlan).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('deletes once when the answer comes twice in the same moment, before the question has re-rendered', async () => {
    let finish = () => {}
    const deleteInstallmentPlan = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(
      <InstallmentPlansModal
        model={modelWith([basePlan])}
        actions={makeActions({ deleteInstallmentPlan })}
        onClose={() => {}}
      />,
    )
    ask()
    const confirm = within(question()!).getByRole('button', { name: 'Delete' })
    // One act: both answers reach the handler of the same render, so only the running delete can turn the second away.
    act(() => {
      confirm.click()
      confirm.click()
    })
    await act(() => {
      finish()
      return Promise.resolve()
    })
    expect(deleteInstallmentPlan).toHaveBeenCalledOnce()
  })

  it('says why when the delete fails, and can be asked again', async () => {
    const toasts: string[] = []
    const actions = makeActions({ deleteInstallmentPlan: vi.fn().mockRejectedValue(new Error('Server said no')) })
    render(
      <ToastContext.Provider value={{ showToast: (message: string) => toasts.push(message) }}>
        <InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />
      </ToastContext.Provider>,
    )
    ask()
    fireEvent.click(within(question()!).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(toasts).toEqual(['Server said no']))
    ask()
    fireEvent.click(within(question()!).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(actions.deleteInstallmentPlan).toHaveBeenCalledTimes(2))
  })

  it('says something even when the failure carries no message', async () => {
    const toasts: string[] = []
    const actions = makeActions({ deleteInstallmentPlan: vi.fn().mockRejectedValue('offline') })
    render(
      <ToastContext.Provider value={{ showToast: (message: string) => toasts.push(message) }}>
        <InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />
      </ToastContext.Provider>,
    )
    ask()
    fireEvent.click(within(question()!).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(toasts).toEqual(['Could not delete']))
  })
})

describe('InstallmentPlansModal — deleting a plan, with motion on', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMotionDisabledForTests(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setMotionDisabledForTests(true)
  })

  it('deletes once when the answer is tapped twice, or Enter pressed, while the question leaves', async () => {
    let finish = () => {}
    const deleteInstallmentPlan = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const actions = makeActions({ deleteInstallmentPlan })
    render(<InstallmentPlansModal model={modelWith([basePlan])} actions={actions} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const sheet = screen.getByRole('alertdialog', { name: 'Delete installment plan?' })
    const confirm = within(sheet).getByRole('button', { name: 'Delete' })
    fireEvent.click(confirm)
    // The leaving question is inert, so neither a second tap nor Enter can answer it again.
    expect(sheet.parentElement).toHaveAttribute('inert')
    fireEvent.click(confirm)
    fireEvent.keyDown(confirm, { key: 'Enter' })
    await act(async () => {
      finish()
      await vi.advanceTimersByTimeAsync(EXIT_MS.sheet * 2)
    })
    expect(deleteInstallmentPlan).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
