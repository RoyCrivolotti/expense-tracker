import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import * as decisionsApi from '#src/data/recommendationDecisionsApi.ts'
import { PossibleDuplicateError } from '#src/data/recommendationsApi.ts'
import type { ExpenseDataset, InstallmentPlan, Label, Transaction } from '#src/types.ts'
import { defaultExpenseSettings } from '#src/engine/index.ts'
import type { ExpenseActions, TransactionSeed } from '../actions'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeLabel, makeTransaction } from '#src/testing/factories.ts'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastContext } from '../hooks/useToast'
import type { ExpenseModel } from '../useExpenseData'
import { TransactionModal } from './TransactionModal'
import formStyles from './TransactionForm.module.css'
import { PINNED_FOOT_VAR } from '../hooks/usePinnedFoot'

vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
}))

// The card question is a lazy chunk that sets `card.ask` when it mounts. Left real, it replaces the spies the card tests
// install whenever the chunk has loaded before the click (under load, or after another test loaded it), so which test
// saw the spy depended on timing. The question has its own tests in CardQuestion.test.tsx; here the spy stands in for it.
vi.mock('../capture/CardQuestion', () => ({ default: () => null }))

function dataset(labels: Label[] = []): ExpenseDataset {
  return {
    flags: [],
    labels,
    attachments: [],
    categories: [{ id: 1, name: 'Groceries', monthlyBudgetCents: 0, sortOrder: 0, active: true }],
    accounts: [{ id: 1, name: 'Cash', kind: 'debit', settlement: 'immediate', active: true }],
    transactions: [],
    accountStatements: [],
    cashActuals: [],
    goalScenarios: [],
    installmentPlans: [],
    wealthAccounts: [],
    wealthCheckins: [],
    settings: { ...defaultExpenseSettings(), defaultAccountId: 1 },
  }
}

function model(
  plan?: InstallmentPlan,
  labels: Label[] = [],
): ExpenseModel {
  const data = dataset(labels)
  return {
    dataset: data,
    lookup: {
      category: () => undefined,
      account: (id) => data.accounts.find((a) => a.id === id),
      categoryName: () => '',
      accountName: () => '',
      flag: () => undefined,
      label: (id) => labels.find((l) => l.id === id),
      attachments: () => [],
      attachmentCount: () => 0,
      installmentPlan: (id) => (plan && plan.id === id ? plan : undefined),
      settlementFor: () => undefined,
      settledBy: () => [],
    },
    descriptionIndex: { search: () => [], resolve: () => undefined },
    months: [],
  }
}

function renderModal(
  props: {
    editing?: Transaction | null
    seed?: TransactionSeed
    onClose?: () => void
    actions?: Partial<ExpenseActions>
    plan?: InstallmentPlan
    labels?: Label[]
  } = {},
) {
  const actions = makeActions(props.actions ?? {})
  const onClose = props.onClose ?? vi.fn()
  const view = render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <TransactionModal
        model={model(props.plan, props.labels)}
        actions={actions}
        editing={props.editing ?? null}
        seed={props.seed}
        onClose={onClose}
      />
    </MoneyFormatProvider>,
  )
  return Object.assign(view, { actions, onClose })
}

function renderModalWithToasts(
  props: Parameters<typeof renderModal>[0],
  onToast: (message: string) => void,
) {
  const actions = makeActions(props?.actions ?? {})
  const onClose = vi.fn()
  const view = render(
    <ToastContext.Provider value={{ showToast: (message: string) => onToast(message) }}>
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionModal
          model={model(props?.plan, props?.labels)}
          actions={actions}
          editing={null}
          seed={props?.seed}
          onClose={onClose}
        />
      </MoneyFormatProvider>
    </ToastContext.Provider>,
  )
  return Object.assign(view, { actions, onClose })
}

/** The single-transaction form is the only literal `<form>` element, so this
 * reliably scopes queries to it even while both forms are mounted (one hidden). */
/** A queue that never changes: its payment first of `left + 1`, with nothing before it. */
function fixedQueue(
  left: number,
  over: Partial<NonNullable<TransactionSeed['queue']>> = {},
): NonNullable<TransactionSeed['queue']> {
  return {
    spot: () => ({ at: 1, of: left + 1 }),
    watch: () => () => {},
    next: () => undefined,
    dontAdd: () => undefined,
    previous: () => undefined,
    following: () => undefined,
    ...over,
  }
}

function singleForm(container: HTMLElement) {
  return within(container.querySelector('form')!)
}

describe('TransactionModal, opening', () => {
  /** Every element that took focus while the sheet opened, however briefly. */
  async function focusedWhileOpening(open: () => void): Promise<Element[]> {
    const seen: Element[] = []
    const record = (event: FocusEvent) => seen.push(event.target as Element)
    document.addEventListener('focusin', record)
    try {
      open()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus())
    } finally {
      document.removeEventListener('focusin', record)
    }
    return seen
  }
  const fields = (seen: Element[]) => seen.filter((el) => el.matches('input, textarea, select'))

  // On a phone a field taking focus as the sheet opens can bring the keyboard up over the payment the person has not
  // read yet. The sheet lands on its Close button and a field waits for a tap.
  it('focuses no field when adding a transaction', async () => {
    expect(fields(await focusedWhileOpening(() => renderModal()))).toEqual([])
  })

  it('focuses no field when reviewing a captured payment', async () => {
    const seed: TransactionSeed = { recommendationId: '0b0c0d0e-1111-4222-8333-444455556699', amountCents: 4380 }
    expect(fields(await focusedWhileOpening(() => renderModal({ seed })))).toEqual([])
  })
})

describe('TransactionModal — batch mode toggle', () => {
  it('shows the Add one / Add multiple toggle for a from-scratch add', () => {
    renderModal()
    expect(screen.getByRole('tab', { name: 'Add one' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Add multiple' })).toBeInTheDocument()
  })

  it('switches to the batch form and back via the toggle', () => {
    renderModal()
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    expect(screen.getByText('Add multiple transactions')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Add multiple' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByRole('tab', { name: 'Add one' }))
    expect(screen.getByText('New transaction')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Add one' })).toHaveAttribute('aria-selected', 'true')
  })

  it('hides the toggle when editing an existing transaction', () => {
    const txn: Transaction = {
      id: 1,
      date: '2026-01-01',
      budgetMonth: '2026-01',
      description: 'Rent',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 1000,
      cancelled: false,
      status: 'posted',
    }
    renderModal({ editing: txn })
    expect(screen.queryByRole('tab', { name: 'Add multiple' })).not.toBeInTheDocument()
    expect(screen.getByText('Edit transaction')).toBeInTheDocument()
  })

  it('hides the toggle when a seed is present (duplicate / shortcut prefill)', () => {
    renderModal({ seed: { description: 'Copied txn', amountCents: 500 } })
    expect(screen.queryByRole('tab', { name: 'Add multiple' })).not.toBeInTheDocument()
  })

  it('keeps what was typed in the single form when switching to batch and back', () => {
    const { container } = renderModal()
    fireEvent.change(singleForm(container).getByLabelText('Description'), {
      target: { value: 'Coffee' },
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Add one' }))
    expect(singleForm(container).getByLabelText('Description')).toHaveValue('Coffee')
  })

  it('keeps what was typed in the batch form when switching to single and back', () => {
    renderModal()
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Add one' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('12')
  })
})

describe('TransactionModal — dangling category/account reference', () => {
  it('keeps a fully-deleted categoryId/accountId selectable via a placeholder, wired through the full modal', () => {
    const editing: Transaction = {
      id: 5,
      date: '2026-07-05',
      budgetMonth: '2026-07',
      description: 'Legacy purchase',
      accountId: 99,
      categoryId: 99,
      type: 'expense',
      amountCents: 1000,
      status: 'posted',
      cancelled: false,
    }
    const { container } = renderModal({ editing })
    const form = singleForm(container)
    expect(form.getByLabelText<HTMLSelectElement>('Category').value).toBe('99')
    expect(form.getByLabelText<HTMLSelectElement>('Account').value).toBe('99')
    expect(form.getAllByText('Deleted (unavailable)')).toHaveLength(2)
  })
})

describe('TransactionModal — closing with unsaved input', () => {
  it('closes without a confirm when nothing has been entered', async () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    fireEvent.keyDown(document, { key: 'Escape' })
    // Awaited, not immediate: with no draft to protect the sheet animates out first.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Discard unsaved changes?')).not.toBeInTheDocument()
  })

  it('asks to confirm before closing when the single form has unsaved input', () => {
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.change(singleForm(container).getByLabelText('Description'), {
      target: { value: 'Coffee' },
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('cancelling the discard confirm keeps the modal open with the input intact', () => {
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.change(singleForm(container).getByLabelText('Description'), {
      target: { value: 'Coffee' },
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(singleForm(container).getByLabelText('Description')).toHaveValue('Coffee')
  })

  it('also asks to confirm when the batch form (not the visible one) has unsaved input', () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '12' } })
    // Switch back to the (empty) single tab — the batch tab's draft is hidden, not gone.
    fireEvent.click(screen.getByRole('tab', { name: 'Add one' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on a swipe down when nothing has been entered', async () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    swipeSheetDown()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Discard unsaved changes?')).not.toBeInTheDocument()
  })

  it('routes a swipe down through the same guard as the close button', () => {
    // A swipe is a close, not a refresh — which is what it used to be, silently,
    // via pull-to-refresh firing inside the scroll-locked sheet.
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.change(singleForm(container).getByLabelText('Description'), {
      target: { value: 'Coffee' },
    })

    swipeSheetDown()

    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(singleForm(container).getByLabelText('Description')).toHaveValue('Coffee')
  })
})

describe('TransactionModal — Escape while a date or month popover is open', () => {
  it('closes just the date popover, not the whole modal', () => {
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Date' }))
    expect(screen.getByRole('dialog', { name: 'Choose a date' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('Discard unsaved changes?')).not.toBeInTheDocument()
  })

  it('closes just the budget month popover, not the whole modal', () => {
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Budget month' }))
    expect(screen.getByRole('dialog', { name: 'Choose a month' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Choose a month' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("closes just a batch row's date popover, not the whole modal", () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    fireEvent.click(screen.getByRole('button', { name: 'Date' }))
    expect(screen.getByRole('dialog', { name: 'Choose a date' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe("TransactionModal — a popover opened during another popover's exit", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMotionDisabledForTests(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setMotionDisabledForTests(true)
  })

  it('keeps the trap paused, so Escape still closes only the new popover', async () => {
    // Close the date popover and open the month popover inside the date popover's 90ms
    // exit window. When each field deferred its own un-pause, the date field's late
    // timer un-paused the trap under the month popover and this Escape closed the whole
    // editor; the owner-side token in usePopoverTrapPause makes the late timer stand down.
    const onClose = vi.fn()
    const { container } = renderModal({ onClose })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Date' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Budget month' }))

    await act(() => vi.advanceTimersByTimeAsync(EXIT_MS.popover * 2))
    fireEvent.keyDown(document, { key: 'Escape' })
    await act(() => vi.advanceTimersByTimeAsync(EXIT_MS.popover))

    expect(screen.queryByRole('dialog', { name: 'Choose a month' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('Discard unsaved changes?')).not.toBeInTheDocument()
  })
})

/** jsdom has no TouchEvent constructor; the gesture only reads `touches[0]`. */
function touchEvent(
  type: string,
  clientY: number,
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: [{ clientY }] })
  return event
}

/** Drags the sheet far enough down to dismiss it, slowly enough that the distance
 *  decides rather than the fling escape in `resolveDismissSnap`. */
function swipeSheetDown(distance = 200) {
  const sheet = screen.getByRole('dialog')
  Object.defineProperty(sheet, 'offsetHeight', { value: 400, configurable: true })
  Object.defineProperty(sheet, 'scrollTop', { value: 0, writable: true })
  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  act(() => {
    sheet.dispatchEvent(touchEvent('touchstart', 0))
  })
  act(() => {
    now += 1000
    sheet.dispatchEvent(touchEvent('touchmove', distance))
  })
  act(() => {
    sheet.dispatchEvent(touchEvent('touchend', distance))
  })
  clock.mockRestore()
}

const receipt = (name = 'flight.jpg') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' })

/**
 * The batch tab's own fields. It renders *before* the single form in the DOM,
 * so indexing from the end of a screen-wide query silently types into the wrong
 * one — which is exactly how the first draft of these tests failed.
 */
function batchRegion(container: HTMLElement) {
  return within(container.querySelector('[data-testid="batch-summary"]')!.parentElement!)
}

/** Fill the minimum a create needs, and stage one receipt against it. */
async function fillAndStage(
  container: HTMLElement,
  file = receipt(),
) {
  const form = singleForm(container)
  fireEvent.change(form.getByLabelText(/amount/i), { target: { value: '198,40' } })
  fireEvent.change(form.getByLabelText(/^description$/i), { target: { value: 'Flight' } })
  const input = container.querySelector('input[type=file]') as HTMLInputElement
  await userEvent.upload(input, file)
}

/** The minimum a from-scratch add needs to pass validation, with no receipt involved. */
function fillMinimum(container: HTMLElement) {
  const form = singleForm(container)
  fireEvent.change(form.getByLabelText(/amount/i), { target: { value: '10,00' } })
  fireEvent.change(form.getByLabelText(/^description$/i), { target: { value: 'Kyoto hotel' } })
}

describe('TransactionModal — withdrawals', () => {
  it('offers no installment plan for a withdrawal', () => {
    const { container } = renderModal()
    const form = singleForm(container)
    expect(form.getByRole('button', { name: 'No plan' })).toBeInTheDocument()
    fireEvent.click(form.getByRole('button', { name: 'Withdraw' }))
    expect(form.queryByRole('button', { name: 'No plan' })).not.toBeInTheDocument()
    fireEvent.click(form.getByRole('button', { name: 'Invest' }))
    expect(form.getByRole('button', { name: 'No plan' })).toBeInTheDocument()
  })

  it('refuses a plan set up before the switch to Withdraw, and shows where to remove it', async () => {
    const { container, actions } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 7 })) },
    })
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    fireEvent.click(screen.getByRole('button', { name: 'New plan' }))
    fireEvent.change(screen.getByLabelText('Total installments'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    const form = singleForm(container)
    fireEvent.click(form.getByRole('button', { name: 'Withdraw' }))
    fireEvent.change(form.getByLabelText(/amount/i), { target: { value: '198,40' } })
    fireEvent.change(form.getByLabelText(/^description$/i), { target: { value: 'Sold ETF' } })
    fireEvent.click(form.getByRole('button', { name: 'Add transaction' }))

    expect(await screen.findByText(/cannot be split into installments/)).toBeInTheDocument()
    expect(screen.getByText('Installment plan')).toBeInTheDocument()
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })

  it('saves a withdrawal as a negative investment', async () => {
    const { container, actions } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 7 })) },
    })
    const form = singleForm(container)
    fireEvent.click(form.getByRole('button', { name: 'Withdraw' }))
    fireEvent.change(form.getByLabelText(/amount/i), { target: { value: '198,40' } })
    fireEvent.change(form.getByLabelText(/^description$/i), { target: { value: 'Sold ETF' } })
    fireEvent.click(form.getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(actions.createTransaction).toHaveBeenCalledTimes(1))
    expect(actions.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'investment', amountCents: -19_840 }),
    )
  })
})

describe('TransactionModal — labels', () => {
  const trip = makeLabel({ id: 1, name: 'Japan trip' })
  const work = makeLabel({ id: 2, name: 'Work trip', color: '#f59e0b', sortOrder: 1 })

  it('applies a label chosen on the add form to the id the create returned', async () => {
    const created = makeTransaction({ id: 42 })
    const setTransactionLabels = vi.fn().mockResolvedValue(undefined)
    const { container, actions } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(created), setTransactionLabels },
      labels: [trip, work],
    })

    fillMinimum(container)
    await userEvent.click(singleForm(container).getByRole('button', { name: 'No labels' }))
    await userEvent.click(screen.getByRole('button', { name: /Japan trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(setTransactionLabels).toHaveBeenCalledWith(42, [1]))
    expect(actions.createTransaction).toHaveBeenCalledTimes(1)
  })

  it('never calls setTransactionLabels when the picker was opened but left untouched', async () => {
    const created = makeTransaction({ id: 42 })
    const { container, actions } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(created) },
      labels: [trip],
    })

    fillMinimum(container)
    await userEvent.click(singleForm(container).getByRole('button', { name: 'No labels' }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(actions.createTransaction).toHaveBeenCalledTimes(1))
    expect(actions.setTransactionLabels).not.toHaveBeenCalled()
  })

  it('does not call setTransactionLabels on an untouched edit', async () => {
    const editing = makeTransaction({ id: 5, labelIds: [1] })
    const { container, actions } = renderModal({
      editing,
      labels: [trip, work],
      actions: { updateTransaction: vi.fn().mockResolvedValue(undefined) },
    })

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledTimes(1))
    expect(actions.setTransactionLabels).not.toHaveBeenCalled()
  })

  it('saves an edited label set against the existing id, additively', async () => {
    const editing = makeTransaction({ id: 5, labelIds: [1] })
    const setTransactionLabels = vi.fn().mockResolvedValue(undefined)
    const { container } = renderModal({
      editing,
      labels: [trip, work],
      actions: { updateTransaction: vi.fn().mockResolvedValue(undefined), setTransactionLabels },
    })

    await userEvent.click(singleForm(container).getByRole('button', { name: '1 label' }))
    await userEvent.click(screen.getByRole('button', { name: /Work trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(setTransactionLabels).toHaveBeenCalledWith(5, [1, 2]))
  })

  it('removing every label sends an empty set, not a skipped call', async () => {
    const editing = makeTransaction({ id: 5, labelIds: [1] })
    const setTransactionLabels = vi.fn().mockResolvedValue(undefined)
    const { container } = renderModal({
      editing,
      labels: [trip],
      actions: { updateTransaction: vi.fn().mockResolvedValue(undefined), setTransactionLabels },
    })

    await userEvent.click(singleForm(container).getByRole('button', { name: '1 label' }))
    await userEvent.click(screen.getByRole('button', { name: /Japan trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(setTransactionLabels).toHaveBeenCalledWith(5, []))
  })

  it('reports a labels failure without treating the already-saved transaction as unsaved', async () => {
    const created = makeTransaction({ id: 42 })
    const setTransactionLabels = vi.fn().mockRejectedValue(new Error('Network is down'))
    const { container, onClose } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(created), setTransactionLabels },
      labels: [trip],
    })

    fillMinimum(container)
    await userEvent.click(singleForm(container).getByRole('button', { name: 'No labels' }))
    await userEvent.click(screen.getByRole('button', { name: /Japan trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    // The row is safe; only its labels failed, so the modal still closes like any
    // other successful save rather than treating a saved transaction as unsaved input.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})

describe('TransactionModal — receipts staged on the add form', () => {
  it('uploads a staged receipt against the id the create returned', async () => {
    const created = makeTransaction({ id: 42 })
    const { container, actions, onClose } = renderModal({
      actions: { createTransaction: vi.fn().mockResolvedValue(created) },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(actions.uploadAttachment).toHaveBeenCalledTimes(1))
    expect(actions.uploadAttachment).toHaveBeenCalledWith(42, expect.any(File))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('keeps the modal open when the row saves but a receipt does not', async () => {
    const { container, onClose } = renderModal({
      actions: {
        createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 42 })),
        uploadAttachment: vi.fn().mockRejectedValue(new Error('Receipt storage is full')),
      },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    // Saved, so closing would strand the receipt with no way back to it.
    await waitFor(() => expect(singleForm(container).getByText(/could not be uploaded/i)).toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
    expect(singleForm(container).getByRole('button', { name: 'Save and retry' })).toBeInTheDocument()
  })

  it('retries the upload as an update, never creating a second transaction', async () => {
    const createTransaction = vi.fn().mockResolvedValue(makeTransaction({ id: 42 }))
    const updateTransaction = vi.fn().mockResolvedValue(undefined)
    const uploadAttachment = vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValue(undefined)
    const { container, onClose } = renderModal({
      actions: { createTransaction, updateTransaction, uploadAttachment },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    const retry = await singleForm(container).findByRole('button', { name: 'Save and retry' })

    fireEvent.click(retry)

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(createTransaction).toHaveBeenCalledTimes(1)
    expect(uploadAttachment).toHaveBeenCalledTimes(2)
    // Routed as an update against the row that already exists, so a field the
    // user corrected while the banner was up is not silently thrown away.
    expect(updateTransaction).toHaveBeenCalledWith(42, expect.anything())
  })

  it('sends a field corrected after a partial save, instead of discarding it', async () => {
    const updateTransaction = vi.fn().mockResolvedValue(undefined)
    const { container } = renderModal({
      actions: {
        createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 42 })),
        updateTransaction,
        uploadAttachment: vi.fn().mockRejectedValueOnce(new Error('storage full')).mockResolvedValue(undefined),
      },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    const retry = await singleForm(container).findByRole('button', { name: 'Save and retry' })

    fireEvent.change(singleForm(container).getByLabelText(/amount/i), {
      target: { value: '189,40' },
    })
    fireEvent.click(retry)

    await waitFor(() => expect(updateTransaction).toHaveBeenCalledTimes(1))
    expect(updateTransaction).toHaveBeenCalledWith(42, expect.objectContaining({ amountCents: 18940 }))
  })

  it('carries the server’s reason into the failure message', async () => {
    // "Receipt storage is full" and a dropped connection were the same sentence;
    // only one of them is worth pressing Retry for.
    const { container } = renderModal({
      actions: {
        createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 42 })),
        uploadAttachment: vi.fn().mockRejectedValue(new Error('Receipt storage is full (2.0 GB)')),
      },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    expect(await singleForm(container).findByRole('alert')).toHaveTextContent('Receipt storage is full (2.0 GB)')
  })

  it('treats a staged receipt as unsaved input when closing', async () => {
    const { container, onClose } = renderModal()
    const input = container.querySelector('input[type=file]') as HTMLInputElement

    await userEvent.upload(input, receipt())
    fireEvent.click(screen.getByRole('button', { name: /close/i }))

    // Without this the photos are dropped silently: nothing else on the form changed.
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('sends a label change made before a retry, not the set the first press already saved', async () => {
    // `editing` is null for the whole create-then-retry session, so comparing the retry
    // press against `editing?.labelIds` would always read "[] vs []" here — the bug this
    // guards is comparing against that fixed snapshot instead of what the first press
    // actually persisted.
    const trip = makeLabel({ id: 1, name: 'Japan trip' })
    const setTransactionLabels = vi.fn().mockResolvedValue(undefined)
    const { container } = renderModal({
      actions: {
        createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 42 })),
        uploadAttachment: vi.fn().mockRejectedValue(new Error('offline')),
        setTransactionLabels,
      },
      labels: [trip],
    })

    await fillAndStage(container)
    await userEvent.click(singleForm(container).getByRole('button', { name: 'No labels' }))
    await userEvent.click(screen.getByRole('button', { name: /Japan trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(setTransactionLabels).toHaveBeenCalledWith(42, [1]))
    const retry = await singleForm(container).findByRole('button', { name: 'Save and retry' })

    // Clear the label the first press just saved, then retry.
    await userEvent.click(singleForm(container).getByRole('button', { name: '1 label' }))
    await userEvent.click(screen.getByRole('button', { name: /Japan trip/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.click(retry)

    await waitFor(() => expect(setTransactionLabels).toHaveBeenCalledTimes(2))
    expect(setTransactionLabels).toHaveBeenLastCalledWith(42, [])
  })
})

describe('TransactionModal — the other tab’s draft', () => {
  it('warns before a batch save discards a single-tab draft', async () => {
    // The single form stays mounted behind the batch tab and keeps its draft,
    // staged receipts included. The batch success path bypassed the close guard.
    const { container, onClose } = renderModal({
      actions: { createTransactions: vi.fn().mockResolvedValue(undefined) },
    })
    const form = singleForm(container)
    fireEvent.change(form.getByLabelText(/amount/i), { target: { value: '50' } })
    fireEvent.change(form.getByLabelText(/^description$/i), { target: { value: 'Taxi' } })

    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    const batch = batchRegion(container)
    fireEvent.change(batch.getByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.change(batch.getByPlaceholderText('e.g. Mercadona'), { target: { value: 'Coffee' } })
    fireEvent.click(batch.getByRole('button', { name: /add 1 transaction/i }))

    expect(await screen.findByText('Discard the other draft?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes straight away when the other tab has nothing in it', async () => {
    const createTransactions = vi.fn().mockResolvedValue(undefined)
    const { container, onClose } = renderModal({ actions: { createTransactions } })

    fireEvent.click(screen.getByRole('tab', { name: 'Add multiple' }))
    const batch = batchRegion(container)
    fireEvent.change(batch.getByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.change(batch.getByPlaceholderText('e.g. Mercadona'), { target: { value: 'Coffee' } })
    fireEvent.click(batch.getByRole('button', { name: /add 1 transaction/i }))

    await waitFor(() => expect(createTransactions).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Discard the other draft?')).not.toBeInTheDocument()
  })

  it('says the transaction is safe when only its receipts are stranded', async () => {
    const { container } = renderModal({
      actions: {
        createTransaction: vi.fn().mockResolvedValue(makeTransaction({ id: 42 })),
        uploadAttachment: vi.fn().mockRejectedValue(new Error('storage full')),
      },
    })

    await fillAndStage(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    await singleForm(container).findByRole('button', { name: 'Save and retry' })

    fireEvent.click(screen.getByRole('button', { name: /close/i }))

    // "You'll lose what you've entered" is both wrong and frightening about the
    // wrong thing once the row is saved.
    expect(await screen.findByText('Leave without the receipts?')).toBeInTheDocument()
    expect(screen.getByText(/The transaction is saved/)).toBeInTheDocument()
  })
})

describe('TransactionModal — installment sub-navigation', () => {
  it('says which payment a plan-linked row is and when the plan ends', () => {
    const plan: InstallmentPlan = {
      id: 7,
      description: 'Sofa',
      totalCount: 24,
      amountCents: 5783,
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      anchorBudgetMonth: '2026-01',
      startInstallmentIndex: 1,
      active: true,
    }
    renderModal({
      editing: makeTransaction({ id: 5, planId: 7, installmentIndex: 21, budgetMonth: '2026-09' }),
      plan,
    })
    expect(screen.getByText('Installment 21/24 · Last payment Dec 2027')).toBeInTheDocument()
  })

  it('switches to the installment view when clicking the installment link', () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    expect(screen.getByText('Installment plan')).toBeInTheDocument()
  })

  it('returns to the fields view when clicking the back button', () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    expect(screen.getByText('Installment plan')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('New transaction')).toBeInTheDocument()
  })

  it('hides the Add one / Add multiple tabs on the installment step, and brings them back', () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    // They switch the whole sheet; the installment step is a page inside it.
    expect(screen.queryByRole('tab', { name: 'Add multiple' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('tab', { name: 'Add multiple' })).toBeInTheDocument()
  })

  it('saves with no plan after a look at the installment step that changed nothing', async () => {
    const { container, actions } = renderModal()
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    expect(screen.getByRole('button', { name: 'New plan', pressed: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    // The preselected New plan was never filled in, so it must not have linked
    // anything — nor left an empty plan behind to fail validation here.
    expect(screen.getByRole('button', { name: /no plan/i })).toBeInTheDocument()

    fireEvent.change(singleForm(container).getByLabelText(/amount/i), { target: { value: '10' } })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(actions.createTransaction).toHaveBeenCalled())
    expect(actions.createInstallmentPlan).not.toHaveBeenCalled()
    expect(vi.mocked(actions.createTransaction).mock.calls[0]?.[0].planId).toBeUndefined()
  })

  it('redirects to the installment view when validation catches an installment error', () => {
    const { container } = renderModal()
    // Navigate to installment step and configure an invalid plan
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    fireEvent.click(screen.getByRole('button', { name: 'New plan' }))
    fireEvent.change(screen.getByLabelText('Total installments'), { target: { value: '0' } })

    // Go back to fields and fill in a valid amount
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.change(singleForm(container).getByLabelText(/amount/i), { target: { value: '10' } })

    // Submit — validation should redirect back to the installment view
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    expect(screen.getByText('Installment plan')).toBeInTheDocument()
    expect(screen.getByText(/whole number/)).toBeInTheDocument()
  })
})

describe('TransactionModal — following a link to another transaction', () => {
  it('rebuilds the form for the row it switches to', () => {
    // `initialFields` runs in a useState initialiser, so without remounting the
    // fields keep showing the transaction you came *from* while the header and
    // the links describe the one you just opened.
    const first = makeTransaction({ id: 1, description: 'Flight', amountCents: 19_840 })
    const second = makeTransaction({ id: 2, description: 'Reimbursement', amountCents: 120_00 })
    const { container, rerender } = renderModal({ editing: first })

    expect(singleForm(container).getByLabelText(/^description$/i)).toHaveValue('Flight')

    rerender(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionModal model={model()} actions={makeActions()} editing={second} onClose={vi.fn()} />
      </MoneyFormatProvider>,
    )

    expect(singleForm(container).getByLabelText(/^description$/i)).toHaveValue('Reimbursement')
  })
})

describe('TransactionModal, a captured payment', () => {
  const REC = '0b0c0d0e-1111-4222-8333-444455556666'

  it('saves through the recommendation, not a plain create', async () => {
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container, actions } = renderModal({
      seed: {
        recommendationId: REC,
        amountCents: 1250,
        description: 'Cafe',
        type: 'expense',
        accountId: 1,
        categoryId: 1,
      },
      actions: { submitRecommendation },
    })

    fillMinimum(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() =>
      expect(submitRecommendation).toHaveBeenCalledWith(
        REC,
        expect.objectContaining({ amountCents: 1000, description: 'Kyoto hotel' }),
        false,
      ),
    )
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })

  it('refuses an installment plan rather than creating the row twice', async () => {
    const submitRecommendation = vi.fn()
    const { container, actions } = renderModal({
      seed: {
        recommendationId: REC,
        amountCents: 1250,
        description: 'Cafe',
        type: 'expense',
        accountId: 1,
        categoryId: 1,
      },
      actions: { submitRecommendation },
    })
    fireEvent.click(screen.getByRole('button', { name: /no plan/i }))
    fireEvent.click(screen.getByRole('button', { name: 'New plan' }))
    fireEvent.change(screen.getByLabelText('Total installments'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    fillMinimum(container)
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    expect(await screen.findByText(/cannot start or join an installment plan/)).toBeInTheDocument()
    expect(submitRecommendation).not.toHaveBeenCalled()
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })
})

describe('TransactionModal, a queue of captured payments', () => {
  const A = '0b0c0d0e-1111-4222-8333-444455556661'
  const B = '0b0c0d0e-1111-4222-8333-444455556662'
  const seedB: TransactionSeed = {
    recommendationId: B,
    amountCents: 300,
    description: 'Bakery',
    type: 'expense',
    accountId: 1,
    categoryId: 1,
  }
  /** A queue whose payment is the first of `left + 1` waiting. */
  const queued = ({
    left = 2,
    ...over
  }: Partial<NonNullable<TransactionSeed['queue']>> & { left?: number } = {}): TransactionSeed => ({
    recommendationId: A,
    amountCents: 1250,
    description: 'Cafe',
    type: 'expense',
    accountId: 1,
    categoryId: 1,
    queue: fixedQueue(left, { next: () => seedB, dontAdd: () => seedB, ...over }),
  })

  it('keeps its buttons in a bar that stays in view, with the form’s error in it', async () => {
    const submitRecommendation = vi.fn().mockRejectedValue(new Error('Offline'))
    const { container } = renderModal({ seed: queued(), actions: { submitRecommendation } })
    const skip = singleForm(container).getByRole('button', { name: "Don't add" })
    const bar = skip.parentElement!
    expect(bar).toHaveClass(formStyles.pinned!)
    expect(bar).toContainElement(singleForm(container).getByRole('button', { name: 'Add and next (2 left)' }))
    // The sheet keeps room for the bar at its foot, so Tab does not stop on a field behind it.
    expect(bar.closest<HTMLElement>('[role="dialog"]')!.style.getPropertyValue(PINNED_FOOT_VAR)).not.toBe('')

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add and next (2 left)' }))

    expect(bar).toContainElement(await screen.findByText('Offline'))
    expect(screen.getAllByText('Offline')).toHaveLength(1)
  })

  it('leaves the ordinary add form and the edit form ending with their buttons, as before', async () => {
    const createTransaction = vi.fn().mockRejectedValue(new Error('Offline'))
    const add = renderModal({ actions: { createTransaction } })
    const save = singleForm(add.container).getByRole('button', { name: 'Add transaction' })
    expect(save.parentElement).not.toHaveClass(formStyles.pinned!)
    expect(save.closest<HTMLElement>('[role="dialog"]')!.style.getPropertyValue(PINNED_FOOT_VAR)).toBe('')
    fireEvent.change(singleForm(add.container).getByLabelText(/amount/i), { target: { value: '3' } })
    fireEvent.click(save)
    expect(save.parentElement).not.toContainElement(await screen.findByText('Offline'))
    add.unmount()

    const edit = renderModal({ editing: makeTransaction({ id: 4 }) })
    expect(singleForm(edit.container).getByRole('button', { name: 'Save changes' }).parentElement).not.toHaveClass(
      formStyles.pinned!,
    )
  })

  it('says how many are left on the save button, and ends with a plain label at the last one', () => {
    const first = renderModal({ seed: queued() })
    expect(singleForm(first.container).getByRole('button', { name: 'Add and next (2 left)' })).toBeInTheDocument()
    first.unmount()

    const last = renderModal({ seed: queued({ left: 0 }) })
    expect(singleForm(last.container).getByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
  })

  it('opens the next payment instead of closing after a save', async () => {
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container, actions, onClose } = renderModal({ seed: queued(), actions: { submitRecommendation } })

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add and next (2 left)' }))

    await waitFor(() => expect(actions.onAdd).toHaveBeenCalledWith(seedB))
    expect(submitRecommendation).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes after the last save', async () => {
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container, actions, onClose } = renderModal({
      seed: queued({ left: 0, next: () => undefined }),
      actions: { submitRecommendation },
    })

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(actions.onAdd).not.toHaveBeenCalled()
  })

  it("moves on to the next payment on Don't add, creating nothing, and closes at the end", () => {
    const first = renderModal({ seed: queued() })
    fireEvent.click(singleForm(first.container).getByRole('button', { name: "Don't add" }))
    expect(first.actions.onAdd).toHaveBeenCalledWith(seedB)
    expect(first.actions.createTransaction).not.toHaveBeenCalled()
    first.unmount()

    const last = renderModal({ seed: queued({ left: 0, dontAdd: () => undefined }) })
    fireEvent.click(singleForm(last.container).getByRole('button', { name: "Don't add" }))
    expect(last.onClose).toHaveBeenCalled()
  })

  it('asks which of two monthly series a payment is, and opens the one picked', async () => {
    const pick = vi.fn()
    const seed: TransactionSeed = {
      ...queued(),
      seriesChoice: [
        { seriesKey: 'a', label: 'Music Plan, due 14 Nov', pick: vi.fn() },
        { seriesKey: 'b', label: 'Cloud Box, due 15 Nov', pick },
      ],
    }
    renderModal({ seed })

    expect(await screen.findByText('Looks like one of your monthly payments. Which one?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Fill in as Cloud Box, due 15 Nov' }))

    expect(pick).toHaveBeenCalledOnce()
  })

  it('starts a fresh form when the same payment is opened filled from another series', () => {
    const view = renderModal({ seed: { ...queued(), description: 'Music Plan', fromSeries: 'a' } })
    const shows = (text: string) => singleForm(view.container).queryByDisplayValue(text)
    expect(shows('Music Plan')).toBeInTheDocument()

    view.rerender(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionModal
          model={model()}
          actions={view.actions}
          editing={null}
          seed={{ ...queued(), description: 'Cloud Box', fromSeries: 'b' }}
          onClose={view.onClose}
        />
      </MoneyFormatProvider>,
    )

    expect(shows('Cloud Box')).toBeInTheDocument()
    expect(shows('Music Plan')).not.toBeInTheDocument()
  })

  it("has no Don't add outside a queue", () => {
    const { container } = renderModal({ seed: { recommendationId: A, amountCents: 100, description: 'Cafe' } })

    expect(singleForm(container).queryByRole('button', { name: "Don't add" })).not.toBeInTheDocument()
  })
})

describe('TransactionModal, a payment that could be dated two ways', () => {
  const notice = {
    text: 'Month end. Check the date and budget month before adding.',
    original: { date: '2026-11-30', label: 'Mon 30 Nov' },
    alternate: { date: '2026-12-01', label: 'Tue 1 Dec' },
  }
  const seed: TransactionSeed = {
    recommendationId: 'r',
    amountCents: 840,
    description: 'Kebab',
    date: '2026-11-30',
    budgetMonth: '2026-11',
    notice,
  }

  it('shows the note and moves the date, and the budget month with it, and back', () => {
    const { container } = renderModal({ seed })
    const form = singleForm(container)
    expect(form.getByRole('note')).toHaveTextContent('Month end.')
    expect(form.getByText(/30 Nov 2026/)).toBeInTheDocument()
    expect(form.getByText(/Nov '26/)).toBeInTheDocument()

    fireEvent.click(form.getByRole('button', { name: 'Use Tue 1 Dec' }))
    expect(form.getByText(/1 Dec 2026/)).toBeInTheDocument()
    expect(form.getByText(/Dec '26/)).toBeInTheDocument()
    expect(form.getByRole('button', { name: 'Back to Mon 30 Nov' })).toBeInTheDocument()

    fireEvent.click(form.getByRole('button', { name: 'Back to Mon 30 Nov' }))
    expect(form.getByText(/30 Nov 2026/)).toBeInTheDocument()
    expect(form.getByText(/Nov '26/)).toBeInTheDocument()
  })

  it('shows no note for a seed without one', () => {
    const { container } = renderModal({ seed: { amountCents: 100, description: 'Cafe' } })

    expect(singleForm(container).queryByRole('note')).not.toBeInTheDocument()
  })
})

describe('TransactionModal, a card the person answered for', () => {
  const card = (over: Partial<NonNullable<TransactionSeed['card']>['answer']> = {}) => ({
    source: 'iberia' as const,
    digits: '4821',
    answer: { accountId: 2, remember: true, ...over },
    unanswered: 'Choose the account for the card ending 4821 first',
    remember: vi.fn<(accountId: number) => Promise<string | null>>().mockResolvedValue(null),
    ask: vi.fn<() => boolean>().mockReturnValue(false),
  })
  const seedWith = (c: ReturnType<typeof card>): TransactionSeed => ({
    recommendationId: 'r',
    amountCents: 840,
    description: 'Kebab',
    type: 'expense',
    accountId: 1,
    categoryId: 1,
    card: c,
  })
  const add = (container: HTMLElement) =>
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

  it('remembers the card for the account the payment is saved with, after it is saved', async () => {
    const order: string[] = []
    const c = card()
    c.remember.mockImplementation(() => {
      order.push('remember')
      return Promise.resolve(null)
    })
    const submitRecommendation = vi.fn().mockImplementation(() => {
      order.push('submit')
      return Promise.resolve(makeTransaction({ id: 9 }))
    })
    const { container } = renderModal({ seed: seedWith(c), actions: { submitRecommendation } })

    add(container)

    await waitFor(() => expect(c.remember).toHaveBeenCalledWith(1))
    expect(order).toEqual(['submit', 'remember'])
  })

  it('does not save, or remember anything, until the card is answered, and says why when the question is not there to say it', async () => {
    const c = card({ accountId: null })
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container } = renderModal({ seed: seedWith(c), actions: { submitRecommendation } })

    add(container)

    expect(await screen.findByText('Choose the account for the card ending 4821 first')).toBeInTheDocument()
    expect(c.ask).toHaveBeenCalledOnce()
    expect(submitRecommendation).not.toHaveBeenCalled()
    expect(c.remember).not.toHaveBeenCalled()
  })

  it('leaves the saying to the question when it is on screen, so the message is shown once', async () => {
    const c = card({ accountId: null })
    c.ask.mockReturnValue(true)
    const submitRecommendation = vi.fn()
    const { container } = renderModal({ seed: seedWith(c), actions: { submitRecommendation } })

    add(container)

    await waitFor(() => expect(c.ask).toHaveBeenCalledOnce())
    expect(screen.queryByText('Choose the account for the card ending 4821 first')).not.toBeInTheDocument()
    expect(submitRecommendation).not.toHaveBeenCalled()
  })

  it('does not remember the card when the payment could not be saved, so no message is told about a payment that was not added', async () => {
    const c = card()
    const submitRecommendation = vi.fn().mockRejectedValue(new Error('Request failed (500)'))
    const { container } = renderModal({ seed: seedWith(c), actions: { submitRecommendation } })

    add(container)

    expect(await screen.findByText('Request failed (500)')).toBeInTheDocument()
    expect(c.remember).not.toHaveBeenCalled()
  })

  it('tells that the payment was added but the card was not remembered, after the form says it was added, and still closes', async () => {
    const shown: string[] = []
    const c = card()
    c.remember.mockResolvedValue(
      'The payment was added, but this card could not be remembered: You already have the most card links allowed. Remove one first.',
    )
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container, onClose } = renderModalWithToasts(
      { seed: seedWith(c), actions: { submitRecommendation } },
      (m) => shown.push(m),
    )

    add(container)

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(shown.at(-1)).toBe(
      'The payment was added, but this card could not be remembered: You already have the most card links allowed. Remove one first.',
    )
    expect(shown.indexOf('Transaction added')).toBeLessThan(shown.length - 1)
  })

  it.each([['remembering is off', { remember: false }]])('does not remember it when %s', async (_name, answer) => {
    const c = card(answer)
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container } = renderModal({ seed: seedWith(c), actions: { submitRecommendation } })

    add(container)

    await waitFor(() => expect(submitRecommendation).toHaveBeenCalled())
    expect(c.remember).not.toHaveBeenCalled()
  })
})

describe('TransactionModal, the description clear button', () => {
  it('shows on a form opened for a captured payment, clears the text, and is not on an ordinary add', () => {
    const captured = renderModal({ seed: { recommendationId: 'r', amountCents: 100, description: 'TAXI DEMO' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear description' }))
    expect(singleForm(captured.container).getByLabelText(/^description$/i)).toHaveValue('')
    captured.unmount()

    renderModal({ seed: { amountCents: 100, description: 'Copied' } })
    expect(screen.queryByRole('button', { name: 'Clear description' })).not.toBeInTheDocument()
  })
})

describe('TransactionModal, the account of a card still to be asked about', () => {
  it('shows Pick an account, not a default, and the ordinary add form still starts on its default account', () => {
    const asked = renderModal({ seed: { recommendationId: 'r', amountCents: 100, description: 'Cab', accountId: 0 } })
    expect(singleForm(asked.container).getByLabelText('Account')).toHaveDisplayValue('Pick an account')
    asked.unmount()

    const ordinary = renderModal()
    expect(singleForm(ordinary.container).getByLabelText('Account')).not.toHaveDisplayValue('Pick an account')
  })

  it('refuses to save while the account is the empty choice, even when the question says answered', async () => {
    const c = {
      source: 'iberia' as const,
      digits: '4821',
      answer: { accountId: 1, remember: true },
      unanswered: 'Choose first',
      remember: vi.fn().mockResolvedValue(null),
      ask: vi.fn(),
    }
    const submitRecommendation = vi.fn()
    const { container } = renderModal({
      seed: {
        recommendationId: 'r',
        amountCents: 100,
        description: 'Cab',
        accountId: 0,
        categoryId: 1,
        type: 'expense',
        card: c,
      },
      actions: { submitRecommendation },
    })

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    expect(await screen.findByText('Choose first')).toBeInTheDocument()
    expect(submitRecommendation).not.toHaveBeenCalled()
  })
})

describe('TransactionModal, the category of a payment with none suggested', () => {
  it('shows Pick a category, not the first category, and the ordinary add form still starts on its default', () => {
    const asked = renderModal({
      seed: { recommendationId: 'r', amountCents: 100, description: 'Cab', accountId: 1, categoryId: 0 },
    })
    expect(singleForm(asked.container).getByLabelText('Category')).toHaveDisplayValue('Pick a category')
    asked.unmount()

    const ordinary = renderModal()
    expect(singleForm(ordinary.container).getByLabelText('Category')).not.toHaveDisplayValue('Pick a category')
  })

  it('refuses to add the payment until a category is chosen, then adds it under that one', async () => {
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container } = renderModal({
      seed: {
        recommendationId: 'r',
        amountCents: 100,
        description: 'Cab',
        accountId: 1,
        categoryId: 0,
        type: 'expense',
      },
      actions: { submitRecommendation },
    })

    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    expect(await screen.findByText('Choose a category')).toBeInTheDocument()
    expect(submitRecommendation).not.toHaveBeenCalled()

    const select = singleForm(container).getByLabelText<HTMLSelectElement>('Category')
    const chosen = Number(select.options[1]!.value)
    fireEvent.change(select, { target: { value: String(chosen) } })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(submitRecommendation).toHaveBeenCalledTimes(1))
    expect(submitRecommendation).toHaveBeenCalledWith('r', expect.objectContaining({ categoryId: chosen }), false)
    expect(chosen).toBeGreaterThan(0)
  })
})

describe('TransactionModal, what a captured payment opens with', () => {
  const seed: TransactionSeed = {
    recommendationId: '0b0c0d0e-1111-4222-8333-444455556688',
    amountCents: 4380,
    type: 'expense',
    accountId: 1,
    categoryId: 0,
  }
  const intro: NonNullable<TransactionSeed['intro']> = {
    arrived: 'Tue 10 Nov, 03:50',
    amount: '−43,80 €',
    message: 'Example Bank alert: 43,80 EUR today',
    reasons: ["the bank's message names no merchant", 'it has no category yet'],
    notes: [],
  }
  const open = (over: Partial<typeof intro> = {}) =>
    renderModal({ seed: { ...seed, intro: { ...intro, ...over } }, actions: { submitRecommendation: vi.fn() } })

  it('shows the bank’s whole message and when it arrived, above the fields', async () => {
    const { container } = open()

    const from = await screen.findByRole('region', { name: 'From your bank' })
    expect(from).toHaveTextContent('From your bank · Tue 10 Nov, 03:50')
    expect(from).toHaveTextContent('Example Bank alert: 43,80 EUR today')
    expect(from.compareDocumentPosition(singleForm(container).getByLabelText(/^Amount/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('has the amount beside the day for the one line it folds to while a keyboard is up, hidden from a screen reader', async () => {
    open()

    const from = await screen.findByRole('region', { name: 'From your bank' })
    const amount = within(from).getByText('−43,80 €')
    expect(amount).toHaveAttribute('aria-hidden', 'true')
    // The day and the amount share the line that stays; the message and the reason are in the part that folds.
    expect(amount.parentElement).toHaveTextContent('From your bank · Tue 10 Nov, 03:50')
    const fold = within(from)
      .getByText(/^Example Bank alert/)
      .closest('div')!.parentElement!
    expect(fold).toHaveTextContent(/Needs a look/)
    expect(fold).not.toContainElement(amount)
    // The line is what useFieldReveal starts the fields below once it sticks.
    expect(from).toHaveAttribute('data-reveal-cover')
  })

  it('says in one line why the payment needs a look', async () => {
    open()

    expect(await screen.findByText(/because/)).toHaveTextContent(
      "Needs a look because the bank's message names no merchant, and it has no category yet.",
    )
  })

  it('says so when nothing is in doubt', async () => {
    open({ reasons: [] })

    expect(await screen.findByText('Nothing in doubt. Filled in the way you added it before.')).toBeInTheDocument()
    expect(screen.queryByText(/Needs a look/)).not.toBeInTheDocument()
  })

  const MATCH = { transactionId: 41, description: 'Cafe at the till', date: '2026-11-09' }
  const withMatch = (over: Partial<typeof intro>) =>
    renderModal({
      seed: { ...seed, possibleMatch: MATCH, intro: { ...intro, ...over } },
      actions: { submitRecommendation: vi.fn() },
    })

  it('says nothing about doubt beside a duplicate block that is the only doubt', async () => {
    withMatch({ reasons: [] })

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Possible duplicate/)
    expect(screen.getByRole('region', { name: 'From your bank' })).not.toHaveTextContent(
      /Needs a look|Nothing in doubt/,
    )
  })

  it('keeps the other reasons beside a duplicate block', async () => {
    withMatch({ reasons: ['it has no category yet'] })

    await screen.findByRole('alert')
    expect(screen.getByRole('region', { name: 'From your bank' })).toHaveTextContent(
      'Needs a look because it has no category yet.',
    )
  })

  it('shows the lines about a monthly payment and a foreign amount above the fields, the second as a warning', async () => {
    const monthly = 'Looks like your monthly Gym, due 14 Nov.'
    const foreign = 'The message says US$18.20. Type the amount in euros your bank charged.'
    const { container } = open({
      notes: [
        { text: monthly, warn: false },
        { text: foreign, warn: true },
      ],
    })

    const first = await screen.findByText(monthly)
    const second = screen.getByText(foreign)
    expect(first.className).not.toBe(second.className)
    expect(second.compareDocumentPosition(singleForm(container).getByLabelText(/^Amount/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('shows no message where none is kept, and still says when and why', async () => {
    open({ message: null })

    expect(await screen.findByRole('region', { name: 'From your bank' })).toHaveTextContent(
      /^From your bank · Tue 10 Nov, 03:50−43,80 €Needs a look because/,
    )
  })

  it('says what the other payment of a same-bill pair is, and only for a pair', async () => {
    const pair =
      "Might be the same bill as EXAMPLE UTILITY, −62,15 €, charged Mon 23 Nov and also waiting. If it's duplicated, choose Dismiss duplicate in the To review list."
    const first = open({ pair })
    expect(await screen.findByText(pair)).toBeInTheDocument()
    first.unmount()

    open()
    await screen.findByRole('region', { name: 'From your bank' })
    expect(screen.queryByText(/Might be the same bill/)).not.toBeInTheDocument()
  })

  it('is titled "Review payment", since it is where the payment is looked over', async () => {
    open()

    expect(await screen.findByRole('heading', { name: 'Review payment' })).toBeInTheDocument()
  })

  it('opens an ordinary add with none of it, under its own title', () => {
    renderModal({})

    expect(screen.queryByRole('region', { name: 'From your bank' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'New transaction' })).toBeInTheDocument()
  })
})

describe('TransactionModal, a captured payment a typed row may duplicate', () => {
  const REC = '0b0c0d0e-1111-4222-8333-444455556677'
  const MATCH = {
    transactionId: 41,
    description: 'Cafe at the till',
    date: '2026-11-09',
    amountCents: 1250,
    type: 'expense',
    accountId: 1,
  }
  const account = () => model().lookup.account(1)!.name
  const seed: TransactionSeed = {
    recommendationId: REC,
    amountCents: 1250,
    description: 'Cafe',
    type: 'expense',
    accountId: 1,
    categoryId: 1,
  }
  const refusedOnce = () =>
    vi
      .fn()
      .mockRejectedValueOnce(new PossibleDuplicateError(MATCH))
      .mockResolvedValue(makeTransaction({ id: 9 }))
  const press = (container: HTMLElement) =>
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

  it('offers the row it found in full with Link instead, turns the form’s button into Add anyway, and shows no error', async () => {
    const submitRecommendation = refusedOnce()
    const { container } = renderModal({ seed, actions: { submitRecommendation } })

    press(container)

    expect(await screen.findByText('Cafe at the till')).toBeInTheDocument()
    // A live region, so a screen reader hears it: the form's own error line stays empty for this refusal.
    expect(screen.getByRole('alert')).toHaveTextContent(
      `Possible duplicate. You already have this entry:Cafe at the tillMon 9 Nov · −12,50 € · ${account()}If it is the same payment:Link instead`,
    )
    // Above the fields, where the list's own match is shown, and brought into view there.
    expect(screen.getByRole('alert').compareDocumentPosition(singleForm(container).getByLabelText(/^Amount/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    // One button adds, and it now says what pressing it means.
    expect(singleForm(container).getByRole('button', { name: 'Add anyway' })).toHaveAttribute('type', 'submit')
    expect(screen.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument()
    expect(submitRecommendation).toHaveBeenCalledWith(REC, expect.anything(), false)
  })

  it('sends the same form again with the override when Add anyway is pressed', async () => {
    const submitRecommendation = refusedOnce()
    const onClose = vi.fn()
    const { container } = renderModal({ seed, onClose, actions: { submitRecommendation } })
    press(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Add anyway' }))

    await waitFor(() => expect(submitRecommendation).toHaveBeenCalledTimes(2))
    expect(submitRecommendation.mock.calls[1]).toEqual([REC, expect.objectContaining({ amountCents: 1250 }), true])
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('shows the match the list found as soon as the form opens, and does not ask twice on Add', async () => {
    const submitRecommendation = vi.fn().mockResolvedValue(makeTransaction({ id: 9 }))
    const { container } = renderModal({ seed: { ...seed, possibleMatch: MATCH }, actions: { submitRecommendation } })

    const block = await screen.findByRole('alert')
    expect(block).toHaveTextContent(
      `Possible duplicate. You already have this entry:Cafe at the tillMon 9 Nov · −12,50 € · ${account()}If it is the same payment:Link instead`,
    )
    // The list found it, so it is above the fields, and the form's own Add goes ahead: no second button for that.
    expect(block.compareDocumentPosition(singleForm(container).getByLabelText(/^Amount/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(screen.queryByRole('button', { name: 'Add anyway' })).not.toBeInTheDocument()
    press(container)

    await waitFor(() => expect(submitRecommendation).toHaveBeenCalledWith(REC, expect.anything(), true))
    expect(submitRecommendation).toHaveBeenCalledTimes(1)
  })

  it('links a payment to the match the list found, with the toast naming the row', async () => {
    vi.mocked(decisionsApi.linkRecommendation).mockResolvedValue(undefined)
    const shown: string[] = []
    const { onClose } = renderModalWithToasts(
      { seed: { ...seed, possibleMatch: MATCH }, actions: { submitRecommendation: vi.fn() } },
      (m) => shown.push(m),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Link instead' }))

    await waitFor(() => expect(decisionsApi.linkRecommendation).toHaveBeenCalledWith(REC, 41))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(shown).toEqual(['Linked \u00b7 to the row "Cafe at the till". Nothing new was added.'])
  })

  it('shows the name of the entry in full however long, and only what an older answer knows of it', async () => {
    const long = 'Weekly groceries for the flat, shared account, with the cleaning things'
    const bare = { transactionId: 41, description: long, date: '2026-11-09' }
    renderModal({ seed: { ...seed, possibleMatch: bare }, actions: { submitRecommendation: vi.fn() } })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `You already have this entry:${long}Mon 9 NovIf it is the same payment:Link instead`,
    )
  })

  it('links the payment to the row, creates nothing and closes', async () => {
    vi.mocked(decisionsApi.linkRecommendation).mockResolvedValue(undefined)
    const onClose = vi.fn()
    const { container, actions } = renderModal({ seed, onClose, actions: { submitRecommendation: refusedOnce() } })
    press(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Link instead' }))

    await waitFor(() => expect(decisionsApi.linkRecommendation).toHaveBeenCalledWith(REC, 41))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(actions.createTransaction).not.toHaveBeenCalled()
  })

  it('says why when the row cannot be linked (gone, or taken by another payment) and still lets the payment be added', async () => {
    vi.mocked(decisionsApi.linkRecommendation).mockRejectedValue(new ApiError('Transaction not found', 404))
    const onClose = vi.fn()
    const { container } = renderModal({ seed, onClose, actions: { submitRecommendation: refusedOnce() } })
    press(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Link instead' }))

    expect(await screen.findByText('Transaction not found')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('does not let an Add anyway the form refused skip the check on the next payment', async () => {
    const NEXT = '0b0c0d0e-1111-4222-8333-444455556678'
    const following: TransactionSeed = { ...seed, recommendationId: NEXT, description: 'Bakery' }
    const submitRecommendation = refusedOnce()
    const onAdd = vi.fn()
    const queue = fixedQueue(1, { next: () => following, dontAdd: () => following })
    const { container, rerender, actions } = renderModal({
      seed: { ...seed, queue },
      actions: { submitRecommendation, onAdd },
    })
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add and next (1 left)' }))
    const anyway = await screen.findByRole('button', { name: 'Add anyway' })
    // The form refuses an empty amount, so this press saves nothing.
    fireEvent.change(singleForm(container).getByLabelText(/amount/i), { target: { value: '' } })
    fireEvent.click(anyway)
    await new Promise((r) => setTimeout(r, 5))
    fireEvent.click(singleForm(container).getByRole('button', { name: "Don't add" }))
    expect(onAdd).toHaveBeenCalledWith(following)
    rerender(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <TransactionModal model={model()} actions={actions} editing={null} seed={following} onClose={vi.fn()} />
      </MoneyFormatProvider>,
    )
    fireEvent.click(singleForm(container).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() => expect(submitRecommendation).toHaveBeenCalledTimes(2))
    expect(submitRecommendation.mock.calls[1]).toEqual([NEXT, expect.anything(), false])
  })

  it('says nothing about doubt above a refused save’s duplicate block', async () => {
    const intro = { arrived: 'Tue 10 Nov, 03:50', amount: '−43,80 €', message: null, reasons: [], notes: [] }
    const { container } = renderModal({ seed: { ...seed, intro }, actions: { submitRecommendation: refusedOnce() } })
    expect(await screen.findByText(/Nothing in doubt/)).toBeInTheDocument()

    press(container)

    await screen.findByRole('alert')
    expect(screen.queryByText(/Nothing in doubt/)).not.toBeInTheDocument()
  })

  it('keeps a failure that is not a duplicate as the form error', async () => {
    const submitRecommendation = vi.fn().mockRejectedValue(new Error('Offline'))
    const { container } = renderModal({ seed, actions: { submitRecommendation } })

    press(container)

    expect(await screen.findByText('Offline')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add anyway' })).not.toBeInTheDocument()
  })
})
