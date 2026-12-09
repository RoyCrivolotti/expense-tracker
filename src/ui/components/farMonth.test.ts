import { describe, expect, it } from 'vitest'
import { farQuestion, saveQuestion } from './farMonth'

describe('farQuestion', () => {
  it('lets a row within three budget months either side save without asking, across a new year', () => {
    for (const budgetMonth of ['2026-09', '2026-10', '2026-12', '2027-02', '2027-03']) {
      expect(farQuestion({ date: `${budgetMonth}-15`, budgetMonth }, '2026-12', 1)).toBeNull()
    }
  })

  it('asks about a budget month four or more months away, naming it and how far', () => {
    expect(farQuestion({ date: '2026-08-31', budgetMonth: '2026-08' }, '2026-12', 1)).toEqual({
      title: 'Check the month',
      message: 'This will be saved in August 2026, 4 months back. Save it there?',
    })
    expect(farQuestion({ date: '2027-04-01', budgetMonth: '2027-04' }, '2026-12', 1)?.message).toBe(
      'This will be saved in April 2027, 4 months ahead. Save it there?',
    )
    expect(farQuestion({ date: '2026-03-02', budgetMonth: '2026-03' }, '2026-12', 1)?.message).toBe(
      'This will be saved in March 2026, 9 months back. Save it there?',
    )
    expect(farQuestion({ date: '2025-01-10', budgetMonth: '2025-01' }, '2026-01', 1)?.message).toBe(
      'This will be saved in January 2025, 12 months back. Save it there?',
    )
  })

  it('asks about the budget month even when the date is this month', () => {
    expect(farQuestion({ date: '2026-12-09', budgetMonth: '2027-06' }, '2026-12', 1)?.message).toBe(
      'This will be saved in June 2027, 6 months ahead. Save it there?',
    )
  })

  it('asks about a far date on its own when the budget month is near', () => {
    expect(farQuestion({ date: '2026-05-20', budgetMonth: '2026-11' }, '2026-12', 1)).toEqual({
      title: 'Check the date',
      message: 'The date is 20 May 2026, 7 months back, though it counts in November 2026. Save it with that date?',
    })
  })

  it('measures the date by the budget start day, so the day after it counts in the next month', () => {
    // With the month starting on the 25th, 26 August is September's: three months before December, so no question.
    expect(farQuestion({ date: '2026-08-26', budgetMonth: '2026-12' }, '2026-12', 25)).toBeNull()
    expect(farQuestion({ date: '2026-08-24', budgetMonth: '2026-12' }, '2026-12', 25)?.title).toBe('Check the date')
  })

  it('asks about a date far ahead under a near month', () => {
    expect(farQuestion({ date: '2027-01-01', budgetMonth: '2026-12' }, '2026-09', 1)?.message).toBe(
      'The date is 1 Jan 2027, 4 months ahead, though it counts in December 2026. Save it with that date?',
    )
  })
})

describe('saveQuestion', () => {
  const current = '2026-12'
  const opening = { date: '2026-03-02', budgetMonth: '2026-03' }
  const plain = { copied: false, inFarMonth: false }
  const far = { copied: false, inFarMonth: true }
  const ask = (
    saved: typeof opening,
    opened = plain,
  ) => saveQuestion(saved, opening, opened, current, 1)

  it('does not ask about a row saved where the form opened it', () => {
    expect(ask(opening)).toBeNull()
  })

  it('asks once the date or the budget month has changed', () => {
    expect(ask({ ...opening, date: '2026-03-03' })?.title).toBe('Check the month')
    expect(ask({ ...opening, budgetMonth: '2026-04' })?.title).toBe('Check the month')
  })

  it('always asks about a copy, even in a far month', () => {
    expect(ask(opening, { copied: true, inFarMonth: false })?.title).toBe('Check the month')
    expect(ask(opening, { copied: true, inFarMonth: true })?.title).toBe('Check the month')
  })

  it('in a far month the person chose, saves a new day in that month at once', () => {
    expect(ask(opening, far)).toBeNull()
    expect(ask({ ...opening, date: '2026-03-28' }, far)).toBeNull()
    expect(ask({ date: '2026-04-01', budgetMonth: '2026-03' }, far)).toBeNull()
    expect(ask({ date: '2025-12-02', budgetMonth: '2026-03' }, far)).toBeNull()
  })

  it('in a far month, asks when the row moves to another budget month', () => {
    expect(ask({ ...opening, budgetMonth: '2026-02' }, far)?.message).toBe(
      'This will be saved in February 2026, 10 months back. Save it there?',
    )
  })

  it('in a far month, asks about a date that strays more than three months from it, either side', () => {
    expect(ask({ ...opening, date: '2025-03-04' }, far)?.message).toBe(
      'The date is 4 Mar 2025, 12 months before March 2026, the month it counts in. Save it with that date?',
    )
    expect(ask({ ...opening, date: '2026-07-01' }, far)?.message).toBe(
      'The date is 1 Jul 2026, 4 months after March 2026, the month it counts in. Save it with that date?',
    )
  })

  it('in a far month, leaves alone a stray date the row already had', () => {
    const stray = { date: '2025-03-04', budgetMonth: '2026-03' }
    expect(saveQuestion(stray, stray, far, current, 1)).toBeNull()
  })
})
