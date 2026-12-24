import { describe, expect, it } from 'vitest'
import { heldListMonth, showsBudgetMonth } from './budgetMonthPill'

describe('showsBudgetMonth', () => {
  it('shows the month on every row of a list that is not filtered to one', () => {
    expect(showsBudgetMonth({ date: '2026-10-04', budgetMonth: '2026-10' }, undefined)).toBe(true)
  })

  it('leaves it off a row dated and budgeted in the list month', () => {
    expect(showsBudgetMonth({ date: '2026-10-04', budgetMonth: '2026-10' }, '2026-10')).toBe(false)
  })

  it('shows it on a row dated in one month and counted in the list month', () => {
    expect(showsBudgetMonth({ date: '2026-09-30', budgetMonth: '2026-10' }, '2026-10')).toBe(true)
  })

  it('shows it on a row of another month, dated and budgeted alike', () => {
    expect(showsBudgetMonth({ date: '2026-09-12', budgetMonth: '2026-09' }, '2026-10')).toBe(true)
  })
})

describe('heldListMonth', () => {
  it('is the month on screen when every row is budgeted in it', () => {
    const rows = [{ budgetMonth: '2026-10' }, { budgetMonth: '2026-10' }]
    expect(heldListMonth(rows, '2026-10')).toBe('2026-10')
  })

  it('is undefined, so every row shows its month, once one row is budgeted in another', () => {
    const rows = [{ budgetMonth: '2026-10' }, { budgetMonth: '2026-09' }]
    expect(heldListMonth(rows, '2026-10')).toBeUndefined()
  })

  it('is undefined when the rows are all of a month other than the one on screen', () => {
    expect(heldListMonth([{ budgetMonth: '2026-09' }], '2026-10')).toBeUndefined()
  })
})
