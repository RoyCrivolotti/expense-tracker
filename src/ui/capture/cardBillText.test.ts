import { describe, expect, it } from 'vitest'
import { doneWord } from './cardBillText'

describe('doneWord', () => {
  it('calls a statement that came to a credit settled, and one of zero or more paid', () => {
    expect(doneWord(-1)).toBe('settled')
    expect(doneWord(-29_050)).toBe('settled')
    expect(doneWord(0)).toBe('paid')
    expect(doneWord(1)).toBe('paid')
  })
})
