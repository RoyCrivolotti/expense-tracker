import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionSeed } from '../actions'
import { makeTransaction } from '#src/testing/factories.ts'
import { openForm as open } from '#src/testing/formKit.tsx'
import { setMotionDisabledForTests } from '../hooks/motion'
import { followsDate } from './budgetMonthRule'

// The native fields take a typed value, which the popovers do not.
vi.mock('../hooks/isNativeDatePicker', () => ({ isNativeDatePicker: () => true }))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
}))

/** The status line's words, which a screen reader reads out as they change. */
const said = () =>
  screen
    .getAllByRole('status')
    .map((s) => s.textContent)
    .join('|')

beforeEach(() => {
  setMotionDisabledForTests(true)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12))
})
afterEach(() => {
  vi.useRealTimers()
  setMotionDisabledForTests(false)
})

describe('the budget month on the global +', () => {
  it('follows the date across a year boundary and says so', () => {
    const f = open()
    expect(f.month()).toBe('2026-12')
    expect(f.note()).toBeNull()

    f.setDate('2027-01-05')
    expect(f.month()).toBe('2027-01')
    expect(f.note()).toHaveTextContent('Budget month moved to January 2027 to match the date.')
    expect(said()).toContain('Budget month moved to January 2027 to match the date.')

    f.setDate('2026-11-30')
    expect(f.month()).toBe('2026-11')
    expect(f.note()).toHaveTextContent('Budget month moved to November 2026 to match the date.')
  })

  it('says nothing when the new date leaves the month where it was', () => {
    const f = open()
    f.setDate('2026-12-31')
    expect(f.month()).toBe('2026-12')
    expect(f.note()).toBeNull()
    expect(said()).not.toContain('Budget month moved')
  })

  it('stays where it was set by hand, and the note goes', () => {
    const f = open()
    f.setDate('2027-02-14')
    expect(f.note()).not.toBeNull()

    f.setMonth('2026-12')
    expect(f.note()).toBeNull()
    f.setDate('2027-03-01')
    expect(f.date()).toBe('2027-03-01')
    expect(f.month()).toBe('2026-12')
    expect(f.note()).toBeNull()
  })

  it('stays where it was set by hand after a visit to the installment step and back', () => {
    const f = open()
    f.setMonth('2027-03')
    fireEvent.click(f.form.getByRole('button', { name: /no plan/i }))
    expect(f.form.queryByLabelText('Date')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    f.setDate('2027-01-10')
    expect(f.month()).toBe('2027-03')
  })

  it('keeps following when the month picker closes on the month it opened with', () => {
    const f = open()
    f.setMonth('2026-12')
    f.setDate('2027-01-20')
    expect(f.month()).toBe('2027-01')
  })

  it('files under the next month past a mid-month start day, on both sides of the new year', () => {
    const f = open({ rolloverDay: 25 })
    f.setDate('2026-12-27')
    expect(f.month()).toBe('2027-01')
    expect(f.note()).toHaveTextContent('January 2027')
    f.setDate('2026-12-24')
    expect(f.month()).toBe('2026-12')
    expect(f.note()).toHaveTextContent('December 2026')
  })
})

describe('the budget month on a form opened from inside a budget month', () => {
  // The + on 1 November in December's list, with a start day that puts 1 November in November by the date rule.
  const dayPlus: TransactionSeed = { date: '2026-11-01', budgetMonth: '2026-12', budgetMonthFixed: true }

  it('never moves with the date, across months and years', () => {
    const f = open({ seed: dayPlus, rolloverDay: 25 })
    expect(f.month()).toBe('2026-12')
    for (const date of ['2026-11-30', '2027-01-26', '2025-12-31', '2026-12-25']) {
      f.setDate(date)
      expect(f.date()).toBe(date)
      expect(f.month()).toBe('2026-12')
    }
    expect(f.note()).toBeNull()
  })

  it('still moves when set by hand', () => {
    const f = open({ seed: dayPlus })
    f.setMonth('2027-01')
    f.setDate('2026-10-02')
    expect(f.month()).toBe('2027-01')
  })
})

describe('which forms follow the date', () => {
  it('an edit keeps its month; a copy, a captured payment and a fresh form follow', () => {
    const txn = makeTransaction({ id: 5, date: '2026-10-03', budgetMonth: '2026-09' })
    expect(followsDate(txn, undefined)).toBe(false)
    expect(followsDate(null, { date: txn.date, budgetMonth: txn.budgetMonth })).toBe(true)
    expect(followsDate(null, { recommendationId: 'r', date: '2026-11-30', budgetMonth: '2026-11' })).toBe(true)
    expect(followsDate(null, { budgetMonth: '2026-11', budgetMonthFixed: true })).toBe(false)
    expect(followsDate(null, undefined)).toBe(true)
  })

  it('an edit whose month differs from its date keeps that month when the date moves', () => {
    const f = open({ editing: makeTransaction({ id: 5, date: '2026-10-03', budgetMonth: '2026-09' }) })
    f.setDate('2027-01-15')
    expect(f.month()).toBe('2026-09')
    expect(f.note()).toBeNull()
  })

  it('a copy starts in the month of the row it came from and then follows the date', () => {
    const f = open({ seed: { date: '2026-10-03', budgetMonth: '2026-09', amountCents: 500 } })
    expect(f.month()).toBe('2026-09')
    f.setDate('2026-10-04')
    expect(f.month()).toBe('2026-10')
    expect(f.note()).toHaveTextContent('October 2026')
  })
})
