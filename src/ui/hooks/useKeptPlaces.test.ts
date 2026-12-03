import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useKeptPlaces } from './useKeptPlaces'

/** The places after the list has been each of `lists` in turn, an arrived one marked with a plus. */
function after(
  lists: string[],
  arriving = false,
) {
  const { result, rerender } = renderHook(({ keys }) => useKeptPlaces(keys, arriving), {
    initialProps: { keys: [...lists[0]!] },
  })
  for (const list of lists.slice(1)) rerender({ keys: [...list] })
  return result.current.map((p) => p.key + (p.arrived ? '+' : '')).join(' ')
}

describe('useKeptPlaces', () => {
  it('keeps a gone item right after what it followed, at either end and in runs', () => {
    expect(after(['abcd', 'bcd'])).toBe('a b c d')
    expect(after(['abcd', 'abd'])).toBe('a b c d')
    expect(after(['abcd', 'ad'])).toBe('a b c d')
    expect(after(['abcd', ''])).toBe('a b c d')
  })

  it('marks what came later, and what came back, as arrived', () => {
    expect(after(['abc', 'bcd'])).toBe('a b c d+')
    expect(after(['abc', 'ac', 'abc'])).toBe('a b+ c')
  })

  it('follows the list’s own order, with the gone one beside its neighbour', () => {
    expect(after(['abc', 'ca'])).toBe('c a b')
  })

  it('marks the first items as arrived only when told to', () => {
    expect(after(['ab'])).toBe('a b')
    expect(after(['ab'], true)).toBe('a+ b+')
  })
})
