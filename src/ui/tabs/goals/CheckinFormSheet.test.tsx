import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('#src/ui/hooks/isNativeDatePicker.ts', () => ({ isNativeDatePicker: () => true }))

import { CheckinFormSheet } from './CheckinFormSheet'
import { reloadWhenNothingOpen, resetUpdateReloadHoldForTests } from '#src/ui/hooks/updateReloadHold.ts'
import { makeWealthCheckin } from '#src/testing/factories.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import type { ExpenseActions } from '#src/ui/actions.ts'
import type { WealthAccount } from '#src/types.ts'

function makeAccount(
  id: number,
  kind: WealthAccount['kind'] = 'investment',
): WealthAccount {
  return { id, name: `Account ${id}`, kind, sortOrder: id, archived: false }
}

function makeActions(): ExpenseActions {
  return {
    createWealthCheckin: vi.fn().mockResolvedValue({ id: 1, checkinDate: '2025-06-01', entries: [] }),
  } as unknown as ExpenseActions
}

describe('CheckinFormSheet', () => {
  it('shows empty state when no accounts exist', () => {
    render(<CheckinFormSheet accounts={[]} actions={makeActions()} />)
    expect(screen.getByText(/add at least one wealth account/i)).toBeInTheDocument()
  })

  it('renders input fields for each active account', () => {
    const accounts = [makeAccount(1), makeAccount(2, 'cash')]
    render(<CheckinFormSheet accounts={accounts} actions={makeActions()} />)
    expect(screen.getByLabelText(/value for account 1/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/value for account 2/i)).toBeInTheDocument()
  })

  it('starts each account from the previous check-in, and new accounts from zero', () => {
    const accounts = [makeAccount(1), makeAccount(2, 'cash')]
    const previous = {
      id: 9,
      checkinDate: '2026-08-05',
      createdAt: '2026-08-05T00:00:00.000Z',
      entries: [{ accountId: 1, valueCents: 11_000_000 }],
    }
    render(<CheckinFormSheet accounts={accounts} previous={previous} actions={makeActions()} />)

    expect(screen.getByLabelText(/value for account 1/i)).toHaveValue('110.000,00')
    // A zero is an empty field with the zero as its placeholder, so typing cannot append to it.
    expect(screen.getByLabelText(/value for account 2/i)).toHaveValue('')
    expect(screen.getByLabelText(/value for account 2/i)).toHaveAttribute('placeholder', '0,00')
  })

  it('selects what a field holds when it is focused, so typing replaces it', () => {
    const previous = {
      id: 9,
      checkinDate: '2026-08-05',
      createdAt: '2026-08-05T00:00:00.000Z',
      entries: [{ accountId: 1, valueCents: 11_000_000 }],
    }
    render(<CheckinFormSheet accounts={[makeAccount(1)]} previous={previous} actions={makeActions()} />)
    const field = screen.getByLabelText<HTMLInputElement>(/value for account 1/i)

    act(() => field.focus())

    expect(field.selectionStart).toBe(0)
    expect(field.selectionEnd).toBe('110.000,00'.length)
  })

  it('takes typed digits as the whole balance in a field that started empty', async () => {
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    const field = screen.getByLabelText<HTMLInputElement>(/value for account 1/i)

    await user.click(field)
    await user.type(field, '5000')

    expect(field).toHaveValue('5000')
  })

  it('renders date input defaulting to today', () => {
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    const dateInput = screen.getByLabelText(/date/i)
    expect(dateInput).toBeInTheDocument()
    expect((dateInput as HTMLInputElement).type).toBe('date')
  })

  it('caps the date field at today so a check-in cannot be future-dated', () => {
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    const dateInput = screen.getByLabelText<HTMLInputElement>(/date/i)
    expect(dateInput.max).toBe(todayIso())
  })

  it('calls createWealthCheckin when form is submitted', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} />)
    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    await user.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(actions.createWealthCheckin).toHaveBeenCalled()
  })

  it('does not read the digits out of a balance typed with a letter in it: it keeps the last amount and the box goes back', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} />)
    const field = screen.getByLabelText('Value for Account 1')
    fireEvent.change(field, { target: { value: '1000' } })
    fireEvent.change(field, { target: { value: '250k' } })
    fireEvent.blur(field)
    expect(field).toHaveValue('1.000,00')
    await user.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(actions.createWealthCheckin).toHaveBeenCalledWith(
      expect.objectContaining({ entries: [{ accountId: 1, valueCents: 100_000 }] }),
    )
  })

  it('puts back what a box held when it was entered, not a half-typed prefix of what ended up not an amount', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} />)
    const field = screen.getByLabelText('Value for Account 1')
    fireEvent.change(field, { target: { value: '5000' } })
    fireEvent.blur(field)
    fireEvent.focus(field)
    // "1" is an amount on the way to "1e9", which is not one.
    fireEvent.change(field, { target: { value: '1' } })
    fireEvent.change(field, { target: { value: '1e9' } })
    fireEvent.blur(field)
    expect(field).toHaveValue('5.000,00')
    await user.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(actions.createWealthCheckin).toHaveBeenCalledWith(
      expect.objectContaining({ entries: [{ accountId: 1, valueCents: 500_000 }] }),
    )
  })

  it('holds a balance of hundreds of digits to the ceiling and shows the ceiling, not Infinity', () => {
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    const field = screen.getByLabelText('Value for Account 1')
    fireEvent.change(field, { target: { value: '9'.repeat(310) } })
    fireEvent.blur(field)
    expect(field).toHaveValue('100.000.000.000,00')
  })

  it('will not save a check-in with every balance at zero, and says why', () => {
    const actions = makeActions()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} />)
    const save = screen.getByRole('button', { name: /save check-in/i })
    expect(save).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Enter at least one balance to save.')
    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    expect(save).toBeEnabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('keeps a zero the user typed or carried over, and drops one they never touched', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    const previous = makeWealthCheckin({
      checkinDate: '2026-08-01',
      entries: [{ accountId: 2, valueCents: 0 }],
    })
    render(
      <CheckinFormSheet
        accounts={[makeAccount(1), makeAccount(2, 'cash'), makeAccount(3, 'cash')]}
        actions={actions}
        previous={previous}
      />,
    )
    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    // Account 3 is typed as zero on purpose; account 2 carries its recorded zero over.
    fireEvent.change(screen.getByLabelText('Value for Account 3'), { target: { value: '0' } })
    await user.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(actions.createWealthCheckin).toHaveBeenCalledWith(
      expect.objectContaining({
        entries: [
          { accountId: 1, valueCents: 100_000 },
          { accountId: 2, valueCents: 0 },
          { accountId: 3, valueCents: 0 },
        ],
      }),
    )
  })

  it('drops a new account left at zero', async () => {
    const actions = makeActions()
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1), makeAccount(2, 'cash')]} actions={actions} />)
    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    await user.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(actions.createWealthCheckin).toHaveBeenCalledWith(
      expect.objectContaining({ entries: [{ accountId: 1, valueCents: 100_000 }] }),
    )
  })

  it('calls onDone when cancel is clicked', async () => {
    const onDone = vi.fn()
    const user = userEvent.setup()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} onDone={onDone} />)
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onDone).toHaveBeenCalled()
  })

  it('skips archived accounts', () => {
    const archived: WealthAccount = { id: 2, name: 'Old account', kind: 'cash', sortOrder: 2, archived: true }
    render(<CheckinFormSheet accounts={[makeAccount(1), archived]} actions={makeActions()} />)
    expect(screen.queryByLabelText(/value for old account/i)).not.toBeInTheDocument()
    expect(screen.getByLabelText(/value for account 1/i)).toBeInTheDocument()
  })

  it('renders note field', () => {
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    expect(screen.getByPlaceholderText(/market correction/i)).toBeInTheDocument()
  })
})

describe('CheckinFormSheet when the save fails', () => {
  it('says so, instead of just re-enabling the button', async () => {
    // The whole Goals tab had no catch anywhere, so a rejected save was an unhandled
    // promise and the only feedback was the spinner stopping. The server refuses a
    // future-dated check-in, which a clock past its slack is enough to reach.
    const actions = {
      createWealthCheckin: vi.fn().mockRejectedValue(new Error('checkinDate cannot be in the future')),
    } as unknown as ExpenseActions
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} />)

    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    await userEvent.click(screen.getByRole('button', { name: /save check-in/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('checkinDate cannot be in the future')
    expect(screen.getByRole('button', { name: /save check-in/i })).toBeEnabled()
  })

  it('does not leave a stale message on the next attempt', async () => {
    const createWealthCheckin = vi
      .fn()
      .mockRejectedValueOnce(new Error('checkinDate cannot be in the future'))
      .mockResolvedValueOnce({ id: 1, checkinDate: '2026-01-01', entries: [] })
    const actions = { createWealthCheckin } as unknown as ExpenseActions
    const onDone = vi.fn()
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={actions} onDone={onDone} />)

    fireEvent.change(screen.getByLabelText('Value for Account 1'), { target: { value: '1000' } })
    await userEvent.click(screen.getByRole('button', { name: /save check-in/i }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /save check-in/i }))
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('CheckinFormSheet east of UTC', () => {
  // 08:00 on the 16th in Auckland is still the 15th in UTC. A UTC-based "today" caps the
  // field a day short there, so the user cannot log the day they are actually living in.
  const original = process.env.TZ

  beforeAll(() => {
    process.env.TZ = 'Pacific/Auckland'
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-15T20:00:00Z'))
  })

  afterAll(() => {
    vi.useRealTimers()
    process.env.TZ = original
  })

  it('defaults to and caps at the local date, not the UTC one', () => {
    render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    const dateInput = screen.getByLabelText<HTMLInputElement>(/date/i)

    expect(dateInput.value).toBe('2026-09-16')
    expect(dateInput.max).toBe('2026-09-16')
  })

  it('holds an app update while it is open, and lets it run once it closes', () => {
    const reload = vi.fn()
    const { unmount } = render(<CheckinFormSheet accounts={[makeAccount(1)]} actions={makeActions()} />)
    reloadWhenNothingOpen(reload)
    expect(reload).not.toHaveBeenCalled()

    unmount()
    expect(reload).toHaveBeenCalledTimes(1)
    resetUpdateReloadHoldForTests()
  })
})
