import { describe, expect, it } from 'vitest'
import { announcedText } from './announced'

describe('announcedText', () => {
  it('names the day the money is due to leave, or to arrive for money coming in', () => {
    expect(announcedText('expense', '2026-12-14')).toBe('Announced, due 14 Dec')
    expect(announcedText(null, '2027-01-03')).toBe('Announced, due 3 Jan')
    expect(announcedText('investment', '2026-11-30')).toBe('Announced, due 30 Nov')
    expect(announcedText('income', '2026-12-01')).toBe('Announced, arrives 1 Dec')
    expect(announcedText('refund', '2026-12-31')).toBe('Announced, arrives 31 Dec')
  })

  it('keeps a day it cannot read as it is', () => {
    expect(announcedText('expense', 'soon')).toBe('Announced, due soon')
  })
})
