// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Egg } from './Egg'

const drawn = (
  share: number,
  from?: number,
) => {
  const { container } = render(<Egg share={share} {...(from === undefined ? {} : { from })} />)
  const paths = [...container.querySelectorAll('path')]
  return {
    outline: paths.some((path) => path.getAttribute('class')?.includes('outline')),
    filled: paths.find((path) => path.getAttribute('class')?.includes('filled')),
    top: Number(container.querySelector('rect')?.getAttribute('y')),
    rising: container.querySelector('rect')?.getAttribute('style') ?? '',
  }
}

describe('the egg', () => {
  it('is full and plain when paid for', () => {
    const { outline, filled } = drawn(1)
    expect(outline).toBe(false)
    expect(filled?.getAttribute('clip-path')).toBeNull()
  })

  it('is a dashed outline with nothing in it when there is no subscription', () => {
    const { outline, filled } = drawn(0)
    expect(outline).toBe(true)
    expect(filled).toBeUndefined()
  })

  it('fills to the share left, from the bottom, and never past full or below empty', () => {
    expect(drawn(0.5).top).toBeCloseTo(41.5)
    expect(drawn(12 / 31).top).toBeGreaterThan(drawn(20 / 31).top)
    expect(drawn(2).outline).toBe(false)
    expect(drawn(2).top).toBe(drawn(1).top)
    expect(drawn(-1).filled).toBeUndefined()
    expect(drawn(-1).top).toBe(drawn(0).top)
  })

  it('rises from where it was when it is told to', () => {
    expect(drawn(1, 0).rising).toBe('--egg-from: 51px;')
    expect(drawn(1).rising).toBe('')
  })
})
