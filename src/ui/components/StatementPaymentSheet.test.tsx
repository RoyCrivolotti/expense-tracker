import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'

vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: vi.fn(() => true) }))
import { isNativeDatePicker } from '../hooks/isNativeDatePicker'
import { StatementPaymentSheet } from './StatementPaymentSheet'
import pillStyles from './primitives.module.css'

function renderSheet(overrides: Partial<Parameters<typeof StatementPaymentSheet>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  render(
    <StatementPaymentSheet
      cardName="Visa"
      yearMonth="2026-09"
      amountCents={12_345}
      paid
      paidOn="2026-09-05"
      onSave={onSave}
      onClose={onClose}
      {...overrides}
    />,
  )
  return { onSave, onClose }
}

it('keeps its title and Close at the top while the rest scrolls, with no keyboard up', () => {
  renderSheet()
  const header = screen.getByRole('heading', { name: 'Visa statement' }).closest('header')!
  expect(header).toContainElement(screen.getByRole('button', { name: 'Close' }))
  expect(getComputedStyle(header).position).toBe('sticky')
})

describe('StatementPaymentSheet — Escape while the paid-on date popover is open', () => {
  // Only this block needs the popover fallback; the native control has no
  // separate focus trap for the Modal to collide with.
  beforeEach(() => {
    vi.mocked(isNativeDatePicker).mockReturnValue(false)
  })

  afterEach(() => {
    vi.mocked(isNativeDatePicker).mockReturnValue(true)
  })

  it('closes just the date popover, not the whole sheet', () => {
    const { onClose } = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: 'Statement paid on' }))
    expect(screen.getByRole('dialog', { name: 'Choose a date' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  // The native input never reports a date it already holds; the calendar does.
  it('does not save when the day that was picked is the one it already has', () => {
    const { onSave } = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: 'Statement paid on' }))

    fireEvent.click(screen.getByRole('button', { name: '5 September 2026' }))

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
  })
})

describe('StatementPaymentSheet — a statement that is due', () => {
  beforeEach(() => {
    // The date field starts on today, so the day has to hold still.
    vi.setSystemTime(new Date(2026, 8, 12, 12))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const dateField = () => screen.getByLabelText('Statement paid on')

  it('offers to mark it paid, with today in the date field', () => {
    renderSheet({ paid: false, paidOn: undefined })

    expect(screen.getByText('Due')).toBeInTheDocument()
    expect(dateField()).toHaveValue('2026-09-12')
    expect(screen.getByRole('button', { name: 'Mark as paid' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Mark as due' })).not.toBeInTheDocument()
  })

  it('marks it paid on today by default and closes', async () => {
    const { onSave, onClose } = renderSheet({ paid: false, paidOn: undefined })

    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid' }))

    expect(onSave).toHaveBeenCalledWith(true, '2026-09-12')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('saves nothing until Mark as paid is pressed, then uses the date that was picked', async () => {
    const { onSave } = renderSheet({ paid: false, paidOn: undefined })

    fireEvent.change(dateField(), { target: { value: '2026-09-03' } })
    expect(onSave).not.toHaveBeenCalled()
    expect(dateField()).toHaveValue('2026-09-03')

    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid' }))
    expect(onSave).toHaveBeenCalledWith(true, '2026-09-03')
  })

  it('keeps the draft date when the field is cleared', () => {
    renderSheet({ paid: false, paidOn: undefined })

    fireEvent.change(dateField(), { target: { value: '' } })

    expect(dateField()).toHaveValue('2026-09-12')
  })

  it('stays open until the save has come back', async () => {
    let finish!: () => void
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { onClose } = renderSheet({ paid: false, paidOn: undefined, onSave })

    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid' }))
    expect(onClose).not.toHaveBeenCalled()

    finish()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('stays open and says why when the save fails, and can be tried again', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Paid date is not a valid day.', 400))
      .mockResolvedValue(undefined)
    const { onClose } = renderSheet({ paid: false, paidOn: undefined, onSave })

    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Paid date is not a valid day.')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mark as paid' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('locks the date and the button while a save is in flight', () => {
    renderSheet({ paid: false, paidOn: undefined, disabled: true })

    expect(dateField()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mark as paid' })).toBeDisabled()
  })
})

describe('StatementPaymentSheet — a statement that is paid', () => {
  const dateField = () => screen.getByLabelText('Statement paid on')

  it('shows it as paid, on the saved date, with a way to mark it due', () => {
    renderSheet()

    expect(screen.getByText('Paid')).toBeInTheDocument()
    expect(dateField()).toHaveValue('2026-09-05')
    expect(screen.getByRole('button', { name: 'Mark as due' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Mark as paid' })).not.toBeInTheDocument()
  })

  it('has no control that is named for the state it is in', () => {
    renderSheet()

    expect(screen.queryByRole('button', { name: 'Paid' })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-pressed]')).toBeNull()
  })

  it('marks it due, without a date, and closes', async () => {
    const { onSave, onClose } = renderSheet()

    await userEvent.click(screen.getByRole('button', { name: 'Mark as due' }))

    expect(onSave).toHaveBeenCalledWith(false, undefined)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('saves a new date at once and stays open', async () => {
    const { onSave, onClose } = renderSheet()

    fireEvent.change(dateField(), { target: { value: '2026-09-09' } })

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(true, '2026-09-09'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does not save a blank date', () => {
    const { onSave } = renderSheet()

    fireEvent.change(dateField(), { target: { value: '' } })

    expect(onSave).not.toHaveBeenCalled()
  })

  it('stays open and says why when a new date cannot be saved', async () => {
    const onSave = vi.fn().mockRejectedValue(new ApiError('Paid date is not a valid day.', 400))
    const { onClose } = renderSheet({ onSave })

    fireEvent.change(dateField(), { target: { value: '2026-09-09' } })

    expect(await screen.findByRole('alert')).toHaveTextContent('Paid date is not a valid day.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('asks for a date when an older paid statement has none', () => {
    renderSheet({ paidOn: undefined })

    expect(screen.getByText('Select date')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark as due' })).toBeEnabled()
  })

  it('locks the date and the button while a save is in flight', () => {
    renderSheet({ disabled: true })

    expect(dateField()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mark as due' })).toBeDisabled()
  })
})

describe('StatementPaymentSheet — a month that comes to a credit', () => {
  it('reads Credit with no minus and Nothing to pay, and offers to settle it on a date, as a payment is marked', async () => {
    const { onSave } = renderSheet({ amountCents: -29_050, paid: false, paidOn: undefined })

    expect(screen.getByText(/^Credit/)).toHaveTextContent(/^Credit 290,50\s€$/)
    expect(screen.getByText('Nothing to pay')).toBeInTheDocument()
    expect(screen.queryByText(/Charge|Due|on the date it was paid/)).toBeNull()
    expect(screen.getByLabelText('Statement settled on')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mark as settled' }))

    expect(onSave).toHaveBeenCalledWith(true, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/))
  })

  it('reads a settled credit as Settled, and undoes it the way Mark as due undoes a payment', async () => {
    const { onSave } = renderSheet({ amountCents: -29_050, paid: true, paidOn: '2026-09-05' })

    expect(screen.getByText('Settled')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mark as not settled' }))

    expect(onSave).toHaveBeenCalledWith(false, undefined)
  })

  it('draws Nothing to pay in the neutral tone, not the due one, and Settled in the paid one', () => {
    renderSheet({ amountCents: -29_050, paid: false, paidOn: undefined })
    const open = screen.getByText('Nothing to pay')
    expect(open.className).toContain(pillStyles.neutral!)
    expect(open.className).not.toContain(pillStyles.warning!)
    cleanup()

    renderSheet({ amountCents: -29_050, paid: true, paidOn: '2026-09-05' })
    expect(screen.getByText('Settled').className).toContain(pillStyles.success!)
  })

  it('keeps a charge as it was: Charge, Due, the paid date and Mark as paid', () => {
    renderSheet({ amountCents: 12_345, paid: false, paidOn: undefined })

    expect(screen.getByText(/^Charge/)).toBeInTheDocument()
    expect(screen.getByText('Due')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    expect(screen.getByText('Transactions shows this payment on the date it was paid.')).toBeInTheDocument()
  })

  it('reads a month at exactly 0,00 as its row does, Nothing to settle, with nothing to mark', () => {
    renderSheet({ amountCents: 0, paid: false, paidOn: undefined })

    const pill = screen.getByText('Nothing to settle')
    expect(pill.className).toContain(pillStyles.neutral!)
    expect(screen.getByText(/^0,00\s€$/)).toBeInTheDocument()
    expect(screen.queryByText(/Charge|Credit|Due|on the date it was paid/)).toBeNull()
    expect(screen.queryByLabelText(/^Statement (paid|settled) on$/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Mark as/ })).toBeNull()
  })
})
