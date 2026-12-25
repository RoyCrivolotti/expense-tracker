import { describe, expect, it } from 'vitest'
import { rowEnds } from './usePhoneChipRow'

describe('which ends of a phone\u2019s chip row have more past them', () => {
  it.each([
    [0, 300, 300, null],
    [0, 300, 301, null],
    [0, 300, 700, 'end'],
    [200, 300, 700, 'both'],
    [400, 300, 700, 'start'],
    [399.5, 300, 700, 'start'],
  ] as const)('scrolled %d of a %dpx window on %dpx of chips: %s', (left, width, total, ends) => {
    expect(rowEnds(left, width, total)).toBe(ends)
  })
})
