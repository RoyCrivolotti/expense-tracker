import { describe, expect, it } from 'vitest'
import { showsBudgetMonth } from './budgetMonthPill'

// The date rides along to show it plays no part: rows in the app always carry one.
const row = (
  date: string,
  budgetMonth: string,
) => ({ date, budgetMonth })

describe('showsBudgetMonth', () => {
  it('shows the month on every row of a list that is not filtered to one', () => {
    expect(showsBudgetMonth(row('2026-10-04', '2026-10'), undefined)).toBe(true)
  })

  it('leaves it off a row dated and budgeted in the list month', () => {
    expect(showsBudgetMonth(row('2026-10-04', '2026-10'), '2026-10')).toBe(false)
  })

  it('leaves it off a row dated in the month before and counted in the list month', () => {
    expect(showsBudgetMonth(row('2026-09-30', '2026-10'), '2026-10')).toBe(false)
  })

  it('leaves it off every row of a month that starts on the 24th, the last days of December included', () => {
    const dates = ['2026-12-24', '2026-12-27', '2026-12-31', '2027-01-01', '2027-01-23']
    for (const date of dates) expect(showsBudgetMonth(row(date, '2027-01'), '2027-01')).toBe(false)
  })

  it('shows it on a row budgeted in another month, whatever its date', () => {
    expect(showsBudgetMonth(row('2026-09-12', '2026-09'), '2026-10')).toBe(true)
    expect(showsBudgetMonth(row('2026-10-02', '2026-11'), '2026-10')).toBe(true)
  })
})
