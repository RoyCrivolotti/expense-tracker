import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The fallback popover, as MonthInput.test.tsx does: the native control is the device's own.
vi.mock('#src/ui/hooks/isNativeDatePicker.ts', () => ({ isNativeDatePicker: () => false }))

import { CONTRIBUTION_STEP_MAX_COUNT, EU_MONEY_FORMAT } from '#src/engine/index.ts'
import { setMotionDisabledForTests } from '#src/ui/hooks/motion.ts'
import { MoneyFormatContext } from '#src/ui/hooks/moneyFormatContext.ts'
import { ContributionStepsList } from './ContributionSteps'
import { openFormCount } from './openForms'

beforeEach(() => setMotionDisabledForTests(true))
afterEach(() => setMotionDisabledForTests(false))

function setup(overrides: Partial<Parameters<typeof ContributionStepsList>[0]> = {}) {
  const onChange = vi.fn()
  const view = render(
    <MoneyFormatContext.Provider value={EU_MONEY_FORMAT}>
      <ContributionStepsList
        steps={[]}
        planStartDate="2026-06-25"
        baseCents={1_500_00}
        startSetIn="Portfolio"
        format={EU_MONEY_FORMAT}
        onChange={onChange}
        {...overrides}
      />
    </MoneyFormatContext.Provider>,
  )
  return { onChange, user: userEvent.setup(), ...view }
}

/** Picks a month in the open picker, by the year it shows and the month's button. */
async function pickMonth(
  user: ReturnType<typeof userEvent.setup>,
  year: number,
  month: string,
) {
  await user.click(screen.getByRole('button', { name: /Change starts in/ }))
  const dialog = screen.getByRole('dialog', { name: 'Choose a month' })
  // The picker opens on the year of the value it holds; step to the year asked for.
  for (let guard = 0; guard < 12 && !within(dialog).queryByText(String(year)); guard++) {
    await user.click(within(dialog).getByRole('button', { name: 'Next year' }))
  }
  await user.click(within(dialog).getByRole('button', { name: `${month} ${year}` }))
}

describe('ContributionStepsList', () => {
  it('lists the amount the plan starts with first, then the changes, each with a way to remove it', async () => {
    const steps = [
      { from: '2027-03', monthlyCents: 2_000_00 },
      { from: '2029-01', monthlyCents: 0 },
    ]
    const { onChange, user } = setup({ steps })

    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]!).getByText('from 25 Jun 2026')).toBeInTheDocument()
    expect(within(rows[0]!).getByText('1.500,00 €/mo')).toBeInTheDocument()
    expect(rows.slice(1).map((row) => row.textContent)).toEqual([
      "from Mar '272.000,00 €/moEdit×",
      "from Jan '29pauseEdit×",
    ])
    expect(screen.getByText('The first line is the amount you start with, set in Portfolio.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: "Remove the change from Mar '27" }))
    expect(onChange).toHaveBeenCalledWith([{ from: '2029-01', monthlyCents: 0 }])
  })

  it('puts Edit and the remove cross in one wrapper, so a row that wraps moves them together and never leaves the cross alone', () => {
    setup({ steps: [{ from: '2027-03', monthlyCents: 2_000_00 }] })
    const edit = screen.getByRole('button', { name: "Edit the change from Mar '27" })
    const remove = screen.getByRole('button', { name: "Remove the change from Mar '27" })

    expect(edit.parentElement).toBe(remove.parentElement)
    expect(edit.parentElement).not.toBe(edit.closest('li'))
    expect(edit.parentElement?.children).toHaveLength(2)
  })

  it('keeps the remove cross in its own wrapper where there is no Edit, a plan with no start date', () => {
    setup({ steps: [{ from: '2027-03', monthlyCents: 2_000_00 }], planStartDate: null })
    const remove = screen.getByRole('button', { name: "Remove the change from Mar '27" })

    expect(remove.parentElement).not.toBe(remove.closest('li'))
  })

  it('names where the starting amount is edited, which is the bar when it is in the bar', () => {
    setup({ startSetIn: 'the bar above' })
    expect(screen.getByText('The first line is the amount you start with, set in the bar above.')).toBeInTheDocument()
  })

  it('shows the starting amount, and no way to edit it here', () => {
    setup()
    const start = screen.getAllByRole('listitem')[0]!
    expect(within(start).queryByRole('button')).not.toBeInTheDocument()
  })

  it('opens a form that starts on the month after the plan starts, and the amount the scenario starts with', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))

    expect(screen.getByRole('button', { name: /Change starts in/ })).toHaveTextContent("Jul '26")
    expect(screen.getByLabelText('Monthly amount from then')).toHaveValue('1.500,00')
    expect(screen.queryByRole('button', { name: '+ Add a change' })).not.toBeInTheDocument()
  })

  it('starts the form from the amount of the last change, which is where the next one is likely to go from', async () => {
    const { user } = setup({ steps: [{ from: '2027-03', monthlyCents: 2_000_00 }] })
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    expect(screen.getByLabelText('Monthly amount from then')).toHaveValue('2.000,00')
  })

  it('adds a change with the month and the amount given, in date order', async () => {
    const { onChange, user } = setup({ steps: [{ from: '2029-01', monthlyCents: 0 }] })
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    await pickMonth(user, 2027, 'Mar')
    const amount = screen.getByLabelText('Monthly amount from then')
    fireEvent.change(amount, { target: { value: '2500' } })
    fireEvent.blur(amount)
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(onChange).toHaveBeenCalledWith([
      { from: '2027-03', monthlyCents: 2_500_00 },
      { from: '2029-01', monthlyCents: 0 },
    ])
  })

  it('adds a pause, which is a change to nothing', async () => {
    const { onChange, user } = setup()
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    const amount = screen.getByLabelText('Monthly amount from then')
    fireEvent.change(amount, { target: { value: '0' } })
    fireEvent.blur(amount)
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(onChange).toHaveBeenCalledWith([{ from: '2026-07', monthlyCents: 0 }])
  })

  it('refuses a month that is not after the plan starts, and says how to change the starting amount', async () => {
    const { onChange, user } = setup()
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    await pickMonth(user, 2026, 'Jun')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/has to start after the plan starts.*edit Monthly investing/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('refuses a month that already has a change', async () => {
    const { onChange, user } = setup({ steps: [{ from: '2027-03', monthlyCents: 2_000_00 }] })
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    await pickMonth(user, 2027, 'Mar')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(screen.getByRole('alert')).toHaveTextContent("There is already a change from Mar '27.")
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not scold before the first try, and drops the form on Cancel', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: '+ Add a change' })).toBeInTheDocument()
  })

  it('needs a plan start, and says where to set one, instead of offering a month to count from nothing', () => {
    setup({ planStartDate: null })
    expect(screen.getByText(/Set a plan start date under Plan start/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Add a change' })).not.toBeInTheDocument()
  })

  it('still lists, and can remove, a change on a scenario that has lost its plan start', async () => {
    const { onChange, user } = setup({ planStartDate: null, steps: [{ from: '2027-03', monthlyCents: 2_000_00 }] })
    await user.click(screen.getByRole('button', { name: "Remove the change from Mar '27" }))
    expect(onChange).toHaveBeenCalledWith([])
  })

  describe('editing a change', () => {
    const steps = [
      { from: '2027-03', monthlyCents: 2_000_00 },
      { from: '2029-01', monthlyCents: 0 },
    ]

    it('opens the form on the change as it is, with Save instead of Add', async () => {
      const { user } = setup({ steps })
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))

      expect(screen.getByRole('button', { name: /Change starts in/ })).toHaveTextContent("Mar '27")
      expect(screen.getByLabelText('Monthly amount from then')).toHaveValue('2.000,00')
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument()
    })

    it('replaces the change with the new amount, in date order', async () => {
      const { onChange, user } = setup({ steps })
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))
      const amount = screen.getByLabelText('Monthly amount from then')
      fireEvent.change(amount, { target: { value: '2750' } })
      fireEvent.blur(amount)
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(onChange).toHaveBeenCalledWith([
        { from: '2027-03', monthlyCents: 2_750_00 },
        { from: '2029-01', monthlyCents: 0 },
      ])
    })

    it('moves a change to another month, which can put it after the others', async () => {
      const { onChange, user } = setup({ steps })
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))
      await pickMonth(user, 2030, 'Jun')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(onChange).toHaveBeenCalledWith([
        { from: '2029-01', monthlyCents: 0 },
        { from: '2030-06', monthlyCents: 2_000_00 },
      ])
    })

    it('lets a change keep its own month, and refuses the month of another', async () => {
      const { onChange, user } = setup({ steps })
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(onChange).toHaveBeenCalledWith(steps)

      onChange.mockClear()
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))
      await pickMonth(user, 2029, 'Jan')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getByRole('alert')).toHaveTextContent("There is already a change from Jan '29.")
      expect(onChange).not.toHaveBeenCalled()
    })

    it('drops the form on Cancel, and closes the add form when an edit opens, and the other way round', async () => {
      const { onChange, user } = setup({ steps })
      await user.click(screen.getByRole('button', { name: "Edit the change from Mar '27" }))
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: '+ Add a change' }))
      expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: "Edit the change from Jan '29" }))
      expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(onChange).not.toHaveBeenCalled()
    })

    it('has no way to edit without a plan start, since a month is counted from it', () => {
      setup({ steps, planStartDate: null })
      expect(screen.queryByRole('button', { name: /^Edit the change/ })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: "Remove the change from Mar '27" })).toBeInTheDocument()
      expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('at the start1.500,00 €/mo')
    })
  })

  it('stops at the limit, and says why', () => {
    const steps = Array.from({ length: CONTRIBUTION_STEP_MAX_COUNT }, (_, i) => ({
      from: `${2027 + i}-01`,
      monthlyCents: 1_000_00,
    }))
    setup({ steps })
    expect(screen.getByRole('button', { name: '+ Add a change' })).toBeDisabled()
    expect(screen.getByText(new RegExp(`can have ${CONTRIBUTION_STEP_MAX_COUNT} changes`))).toBeInTheDocument()
  })

  it('wraps December into the January after it for a plan that starts then', async () => {
    const { user } = setup({ planStartDate: '2026-12-10' })
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    expect(screen.getByRole('button', { name: /Change starts in/ })).toHaveTextContent("Jan '27")
  })
})

describe('the form for a change counts as open while it is', () => {
  it('is open from Add a change until it is added or cancelled, and from Edit until it is saved', async () => {
    const { user } = setup({ steps: [{ from: '2026-09', monthlyCents: 2_000_00 }] })
    expect(openFormCount()).toBe(0)
    await user.click(screen.getByRole('button', { name: '+ Add a change' }))
    expect(openFormCount()).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(openFormCount()).toBe(0)
    await user.click(screen.getByRole('button', { name: /^Edit the change from/ }))
    expect(openFormCount()).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(openFormCount()).toBe(0)
  })
})
