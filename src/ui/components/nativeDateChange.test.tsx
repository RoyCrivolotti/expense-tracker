import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { isDayTap } from './nativeDateChange'
import { NativeDateOverlay } from './NativeDateOverlay'

describe('isDayTap', () => {
  it.each([
    ['another day of the month', '2026-12-03', '2026-12-24', true],
    ['another day number in another month', '2026-01-31', '2026-03-05', true],
    ['a higher day number in another month', '2026-02-12', '2026-03-31', true],
    ['the last day of the same month, coming from an earlier one', '2026-02-03', '2026-02-28', true],
    ['only the month', '2026-03-12', '2026-04-12', false],
    ['only the year', '2026-03-12', '2028-03-12', false],
    ['December to January, which stays in the same year', '2026-12-31', '2026-01-31', false],
    ['a day number that shrank to fit February', '2026-01-31', '2026-02-28', false],
    ['a day number that shrank to fit a leap February', '2027-01-31', '2028-02-29', false],
    ['29 February on a year without one', '2028-02-29', '2027-02-28', false],
    ['a day number that shrank to fit a 30-day month', '2026-03-31', '2026-04-30', false],
    ['the same day', '2026-12-03', '2026-12-03', false],
    ['from an unknown date', '', '2026-12-03', false],
    ['to no date', '2026-12-03', '', false],
  ])('%s', (_name, shown, next, expected) => {
    expect(isDayTap(shown, next)).toBe(expected)
  })
})

/** A form's own state behind the field, since the value coming back is what the rule reads. */
function Harness(props: { type?: 'date' | 'month'; start: string; max?: string }) {
  const [value, setValue] = useState(props.start)
  return (
    <NativeDateOverlay
      type={props.type ?? 'date'}
      value={value}
      label={value}
      ariaLabel="Date"
      max={props.max}
      onChange={setValue}
    />
  )
}

function openPicker(props: Parameters<typeof Harness>[0]) {
  render(<Harness {...props} />)
  const input = screen.getByLabelText('Date')
  act(() => input.focus())
  const pick = (value: string) => fireEvent.change(input, { target: { value } })
  return { input, pick }
}

describe('closing the iOS picker, which is dropping focus', () => {
  it('closes on a tapped day and keeps that date', () => {
    const { input, pick } = openPicker({ start: '2026-12-03' })
    pick('2026-12-24')
    expect(input).not.toHaveFocus()
    expect(input).toHaveValue('2026-12-24')
  })

  it('stays open while the wheels turn, then closes on the day', () => {
    const { input, pick } = openPicker({ start: '2026-12-31' })
    for (const spun of ['2026-01-31', '2026-02-28', '2027-02-28', '2027-03-28']) {
      pick(spun)
      expect(input).toHaveFocus()
    }
    pick('2027-03-05')
    expect(input).not.toHaveFocus()
    expect(input).toHaveValue('2027-03-05')
  })

  it('stays open when an empty field is given today by opening it', () => {
    const { input, pick } = openPicker({ start: '' })
    pick('2026-12-03')
    expect(input).toHaveFocus()
    pick('2026-12-24')
    expect(input).not.toHaveFocus()
  })

  it('stays open on the first spin after Reset, which starts from a date the field does not hold', () => {
    const { input, pick } = openPicker({ start: '2026-12-03' })
    pick('2026-01-03')
    fireEvent.input(input)
    pick('2026-01-28')
    expect(input).toHaveFocus()
  })

  it('stays open on a date outside the range, which is not the one kept', () => {
    const { input, pick } = openPicker({ start: '2026-12-02', max: '2026-12-03' })
    pick('2026-12-24')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('2026-12-03')
    // The picker is still on the 24th, so November brings the 24th with it.
    pick('2026-11-24')
    expect(input).toHaveFocus()
    pick('2026-11-05')
    expect(input).not.toHaveFocus()
  })

  it('starts again from the field when reopened after a date outside the range', () => {
    const { input, pick } = openPicker({ start: '2026-12-02', max: '2026-12-03' })
    pick('2026-12-24')
    act(() => input.blur())
    act(() => input.focus())
    pick('2026-11-03')
    expect(input).toHaveFocus()
  })

  it('never closes the month picker', () => {
    const { input, pick } = openPicker({ type: 'month', start: '2026-12' })
    pick('2026-11')
    expect(input).toHaveFocus()
  })
})
