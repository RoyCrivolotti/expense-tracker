import { describe, expect, it } from 'vitest'
import { nameParts } from './tooltipNames'

describe('where a one-line card cuts its names', () => {
  it('keeps from the word where two names part', () => {
    expect(nameParts(['Buy a flat in 2028, 20% down', 'Buy a flat in 2028, 30% down', 'Rent'])).toEqual([
      { head: 'Buy a flat in 2028, ', tail: '20% down' },
      { head: 'Buy a flat in 2028, ', tail: '30% down' },
      { head: 'Rent', tail: '' },
    ])
  })

  it('reads the parting word whole, even where they part inside it', () => {
    expect(nameParts(['Flat 2028', 'Flat 2030'])).toEqual([
      { head: 'Flat ', tail: '2028' },
      { head: 'Flat ', tail: '2030' },
    ])
  })

  it('keeps the next word where one name is the other and more', () => {
    expect(nameParts(['Plan', 'Plan B', 'Plan (editing)'])).toEqual([
      { head: 'Plan', tail: '' },
      { head: 'Plan ', tail: 'B' },
      { head: 'Plan ', tail: '(editing)' },
    ])
  })

  it('cuts at the end names that part early, inside their first word, or are alone', () => {
    expect(nameParts(['Rent', 'Renting a flat', 'Savings', 'Saver plan'])).toEqual([
      { head: 'Rent', tail: '' },
      { head: 'Renting a flat', tail: '' },
      { head: 'Savings', tail: '' },
      { head: 'Saver plan', tail: '' },
    ])
    expect(nameParts(['Alone'])).toEqual([{ head: 'Alone', tail: '' }])
    expect(nameParts([])).toEqual([])
  })

  it('keeps every letter, in order, in the two parts', () => {
    const names = ['Buy flat 2028 with 20% down', 'Buy flat 2028 with 30% down', 'Buy flat 2030', 'Plan', 'Plan B']
    expect(nameParts(names).map((p) => p.head + p.tail)).toEqual(names)
  })
})
