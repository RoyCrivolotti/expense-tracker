import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOUBLE_TAP_MS } from '../capture/doubleTap'
import { useSolidLayer } from './useSolidLayer'

function Layer({ leaving }: { leaving: boolean }) {
  const layer = useSolidLayer<HTMLDivElement>(leaving)
  return <div ref={layer} data-testid="layer" />
}

/** False when the browser was told not to turn the touch into a click. */
const lift = (
  el: HTMLElement,
  cancelable = true,
) => fireEvent(el, new Event('touchend', { bubbles: true, cancelable }))

describe('useSolidLayer', () => {
  it('lets a touch click while the sheet is open', () => {
    render(<Layer leaving={false} />)
    expect(lift(screen.getByTestId('layer'))).toBe(true)
  })

  it('calls off the click of a finger that came down while the sheet left, also once the layer has gone', () => {
    const { rerender, unmount } = render(<Layer leaving={false} />)
    const layer = screen.getByTestId('layer')
    rerender(<Layer leaving />)
    expect(lift(layer)).toBe(false)
    unmount()
    expect(layer.isConnected).toBe(false)
    expect(lift(layer)).toBe(false)
  })

  it('leaves a finger that is scrolling alone', () => {
    render(<Layer leaving />)
    expect(lift(screen.getByTestId('layer'), false)).toBe(true)
  })
})

describe('a second tap after the layer has gone', () => {
  const CLOSE = { detail: 1, clientX: 350, clientY: 80, bubbles: true }
  const ELSEWHERE = { detail: 1, clientX: 60, clientY: 600, bubbles: true }
  const pressed = vi.fn()
  const pressPage = (at: typeof CLOSE) => fireEvent.click(document.body, at)
  beforeEach(() => {
    vi.useFakeTimers()
    pressed.mockClear()
    document.body.addEventListener('click', pressed)
  })
  afterEach(() => {
    document.body.removeEventListener('click', pressed)
    vi.runAllTimers()
    vi.useRealTimers()
  })

  /** Closed by a tap at that place, `wait` ms after it, with the exit played or, as with Reduce Motion, gone at once. */
  function close(
    exits: boolean,
    { wait = 0, tap = CLOSE } = {},
  ) {
    const { rerender, unmount } = render(<Layer leaving={false} />)
    fireEvent.click(screen.getByTestId('layer'), tap)
    vi.advanceTimersByTime(wait)
    if (exits) rerender(<Layer leaving />)
    return () => {
      unmount()
      pressed.mockClear()
    }
  }

  it.each([
    ['with the exit played', true],
    ['gone at once', false],
  ])('is dropped at the same place until half a second after the first, %s', (_, exits) => {
    close(exits)()
    vi.advanceTimersByTime(300)
    pressPage(CLOSE)
    expect(pressed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 300)
    pressPage(CLOSE)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it.each([
    ['with the exit played', true],
    ['gone at once', false],
  ])('works at once anywhere else, %s', (_, exits) => {
    close(exits)()
    pressPage(ELSEWHERE)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it('counts from the tap, not from a close that came later, such as a slow save', () => {
    close(false, { wait: 400 })()
    vi.advanceTimersByTime(99)
    pressPage(CLOSE)
    expect(pressed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    pressPage(CLOSE)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it('is let through when the sheet was closed without a tap, or long after the last one', () => {
    close(false, { tap: { ...CLOSE, detail: 0 } })()
    pressPage(CLOSE)
    expect(pressed).toHaveBeenCalledOnce()
    close(false, { wait: DOUBLE_TAP_MS })()
    pressPage(CLOSE)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it('takes a tap made on the page while the sheet left for a first one, so a second at that place works', () => {
    const gone = close(true)
    fireEvent.click(screen.getByTestId('layer'), ELSEWHERE)
    gone()
    pressPage(ELSEWHERE)
    expect(pressed).toHaveBeenCalledOnce()
  })
})
