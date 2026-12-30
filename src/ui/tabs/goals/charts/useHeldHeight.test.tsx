import { useRef } from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useHeldHeight } from './useHeldHeight'

function Title({ held }: { held: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useHeldHeight(ref, held)
  return <h3 ref={ref}>Title</h3>
}
const tall = (height: number) =>
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height } as DOMRect)
const minHeight = () => screen.getByRole('heading').style.minHeight

afterEach(() => vi.restoreAllMocks())

describe('useHeldHeight', () => {
  it('keeps the height it had before it was held, and lets go after', () => {
    tall(72)
    const { rerender } = render(<Title held={false} />)
    expect(minHeight()).toBe('')
    tall(54)
    rerender(<Title held />)
    expect(minHeight()).toBe('72px')
    rerender(<Title held={false} />)
    expect(minHeight()).toBe('')
  })

  it('lets go when the window changes size', () => {
    tall(72)
    const { rerender } = render(<Title held={false} />)
    rerender(<Title held />)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(minHeight()).toBe('')
  })

  it('holds nothing it never measured', () => {
    render(<Title held />)
    expect(minHeight()).toBe('')
  })
})
