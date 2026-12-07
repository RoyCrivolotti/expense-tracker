import { useRef } from 'react'
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resizeObservers } from '#src/test/setup.ts'
import { usePublishHeight } from './usePublishHeight'

function Bar({ enabled = true, plus }: { enabled?: boolean; plus?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  usePublishHeight(ref, '--test-bar', enabled, plus)
  return <div ref={ref} />
}

const published = () => document.documentElement.style.getPropertyValue('--test-bar')

describe('usePublishHeight', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('publishes the height while mounted, follows a resize, and clears it on unmount', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60)
    const { unmount } = render(<Bar />)
    expect(published()).toBe('60px')

    // The label wrapping onto another line at phone width.
    height.mockReturnValue(73)
    resizeObservers.at(-1)?.trigger()
    expect(published()).toBe('73px')

    unmount()
    expect(published()).toBe('')
  })

  it('lets go of the height as soon as it is switched off, while the bar is still mounted', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60)
    const { rerender } = render(<Bar />)
    expect(published()).toBe('60px')

    // The bar is leaving: what sits above it should start coming down now.
    rerender(<Bar enabled={false} />)
    expect(published()).toBe('')
  })

  it('adds a gap to the height when asked to', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(95)
    render(<Bar plus="0.5rem" />)
    expect(published()).toBe('calc(95px + 0.5rem)')
    height.mockReturnValue(185)
    resizeObservers.at(-1)?.trigger()
    expect(published()).toBe('calc(185px + 0.5rem)')
  })
})
