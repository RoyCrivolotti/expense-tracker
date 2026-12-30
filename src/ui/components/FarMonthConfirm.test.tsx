import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionSeed } from '../actions'
import { makeTransaction } from '#src/testing/factories.ts'
import { openForm } from '#src/testing/formKit.tsx'
import { makeActions } from '#src/testing/makeActions.ts'
import { setMotionDisabledForTests } from '../hooks/motion'

vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
}))

const QUESTION = 'This will be saved in March 2026, 9 months back. Save it there?'

/** A form with an amount and a description typed, so a save is valid. */
function filled(options: Parameters<typeof openForm>[0] = {}) {
  const f = openForm(options)
  fireEvent.change(f.form.getByLabelText(/amount/i), { target: { value: '12,50' } })
  fireEvent.change(f.form.getByLabelText(/^description$/i), { target: { value: 'Bakery' } })
  return f
}

const saveButton = (f: ReturnType<typeof openForm>) =>
  f.form.getAllByRole<HTMLButtonElement>('button').find((b) => b.type === 'submit')!
const question = () => screen.queryByRole('alertdialog')

beforeEach(() => {
  setMotionDisabledForTests(true)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 9 December 2026: the current budget month is December with the month starting on the 1st.
  vi.setSystemTime(new Date(2026, 11, 9, 12))
})
afterEach(() => {
  vi.useRealTimers()
  setMotionDisabledForTests(false)
})

describe('saving far from this month', () => {
  it('asks first, naming the month, and saves once on Save', async () => {
    const f = filled()
    f.setDate('2026-03-02')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent(QUESTION)
    expect(f.actions.createTransaction).not.toHaveBeenCalled()

    const save = screen.getByRole('button', { name: 'Save' })
    fireEvent.click(save)
    fireEvent.click(save)
    await waitFor(() => expect(f.actions.createTransaction).toHaveBeenCalledTimes(1))
    expect(f.actions.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-03-02', budgetMonth: '2026-03' }),
      expect.stringMatching(/^[0-9a-f]{32}$/),
    )
  })

  it('still follows the date and asks after a name is picked from the names a captured payment offers', async () => {
    const seed: TransactionSeed = {
      names: {
        options: [
          { description: 'Bakery north', categoryId: 1, detail: 'Groceries' },
          { description: 'Market stand', categoryId: null, detail: '' },
        ],
        more: 0,
      },
    }
    const f = filled({ seed })
    fireEvent.click(await screen.findByRole('button', { name: 'Fill in as Bakery north, Groceries' }))
    expect(f.form.getByDisplayValue('Bakery north')).toBeInTheDocument()
    // The pick touched the name and category only: the month is where it was and still moves with the date.
    expect(f.month()).toBe('2026-12')
    f.setDate('2026-03-02')
    expect(f.month()).toBe('2026-03')
    expect(f.note()).toHaveTextContent(/^Budget month moved to/)
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent(QUESTION)
    expect(f.actions.createTransaction).not.toHaveBeenCalled()
  })

  it('asks on Enter in a field too', () => {
    const f = filled()
    f.setDate('2027-05-01')
    fireEvent.submit(f.form.getByLabelText(/^description$/i).closest('form')!)
    expect(question()).toHaveTextContent('This will be saved in May 2027, 5 months ahead. Save it there?')
  })

  it('goes back to the form with everything as it was on Go back, and asks again on the next save', async () => {
    const f = filled()
    f.setDate('2026-03-02')
    fireEvent.click(saveButton(f))
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(f.date()).toBe('2026-03-02')
    expect(f.form.getByLabelText<HTMLInputElement>(/^description$/i).value).toBe('Bakery')
    expect(f.actions.createTransaction).not.toHaveBeenCalled()

    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent(QUESTION)
  })

  it('saves at once within three months either side', async () => {
    const f = filled()
    f.setDate('2026-09-01')
    fireEvent.click(saveButton(f))
    expect(question()).toBeNull()
    await waitFor(() => expect(f.actions.createTransaction).toHaveBeenCalledTimes(1))
  })

  it('asks about a far month set by hand when the date is today', () => {
    const f = filled()
    f.setMonth('2027-06')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent('This will be saved in June 2027, 6 months ahead. Save it there?')
  })

  it('lets the form say what is missing before it asks anything', () => {
    const f = openForm()
    f.setDate('2026-03-02')
    fireEvent.click(saveButton(f))
    expect(question()).toBeNull()
  })
})

describe('which saves ask', () => {
  const old = makeTransaction({ id: 7, date: '2026-03-02', budgetMonth: '2026-03', amountCents: -1250 })

  it('an edit of a far row that leaves its date and month alone does not ask', async () => {
    const actions = makeActions()
    const f = openForm({ editing: old, actions })
    fireEvent.change(f.form.getByLabelText(/amount/i), { target: { value: '13,00' } })
    fireEvent.click(saveButton(f))
    expect(question()).toBeNull()
    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledTimes(1))
  })

  it('an edit that moves a row far away asks', () => {
    const f = openForm({ editing: makeTransaction({ id: 8, date: '2026-12-01', budgetMonth: '2026-12' }) })
    f.setMonth('2026-07')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent('This will be saved in July 2026, 5 months back. Save it there?')
  })

  it('a copy of an old row asks even with its date unchanged', () => {
    const copy: TransactionSeed = { date: old.date, budgetMonth: old.budgetMonth, copied: true }
    const f = filled({ seed: copy })
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent(QUESTION)
  })

  it("a day's + in a far month saves a new day in that month without asking", async () => {
    const dayPlus: TransactionSeed = { date: '2026-03-03', budgetMonth: '2026-03', budgetMonthFixed: true }
    const f = filled({ seed: dayPlus })
    f.setDate('2026-03-04')
    fireEvent.click(saveButton(f))
    expect(question()).toBeNull()
    await waitFor(() => expect(f.actions.createTransaction).toHaveBeenCalledTimes(1))
  })

  it("a day's + in a far month asks when the row is moved out of that month", () => {
    const dayPlus: TransactionSeed = { date: '2026-03-03', budgetMonth: '2026-03', budgetMonthFixed: true }
    const f = filled({ seed: dayPlus })
    f.setMonth('2026-02')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent('This will be saved in February 2026, 10 months back. Save it there?')
  })

  it("a day's + in a near month still asks when its date is moved far", () => {
    const dayPlus: TransactionSeed = { date: '2026-12-03', budgetMonth: '2026-12', budgetMonthFixed: true }
    const f = filled({ seed: dayPlus })
    f.setDate('2026-03-02')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent('The date is 2 Mar 2026, 9 months back, though it counts in December 2026.')
  })

  it("a day's + in a far month asks when the date is typed into another year", () => {
    const dayPlus: TransactionSeed = { date: '2026-03-03', budgetMonth: '2026-03', budgetMonthFixed: true }
    const f = filled({ seed: dayPlus })
    f.setDate('2025-03-04')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent(
      'The date is 4 Mar 2025, 12 months before March 2026, the month it counts in. Save it with that date?',
    )
    expect(f.actions.createTransaction).not.toHaveBeenCalled()
  })

  it('an edit of a far row asks when its date is typed into another year', () => {
    const f = openForm({ editing: old })
    f.setDate('2025-03-02')
    fireEvent.click(saveButton(f))
    expect(question()).toHaveTextContent('The date is 2 Mar 2025, 12 months before March 2026')
  })

  it('an edit of a far row that fixes only its day does not ask', async () => {
    const actions = makeActions()
    const f = openForm({ editing: old, actions })
    f.setDate('2026-03-05')
    fireEvent.click(saveButton(f))
    expect(question()).toBeNull()
    await waitFor(() => expect(actions.updateTransaction).toHaveBeenCalledTimes(1))
  })
})
