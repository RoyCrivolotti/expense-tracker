import { cleanup, createEvent, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_MS } from './chartGesture'
import { useScrollThroughTouch } from './useScrollThroughTouch'

const WIDTH = 375
const read = vi.fn()

function Chart({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<SVGSVGElement>(null)
  useScrollThroughTouch(ref, enabled, (x) => {
    read(x)
  })
  return <svg ref={ref} data-testid="chart" />
}

function chart(enabled = true): SVGSVGElement {
  const svg = render(<Chart enabled={enabled} />).getByTestId('chart') as unknown as SVGSVGElement
  svg.getBoundingClientRect = () =>
    ({ left: 0, right: WIDTH, top: 0, bottom: 200, width: WIDTH, height: 200 }) as DOMRect
  return svg
}

/** Sends a touch event and says whether the chart refused the browser its own answer to it. */
function send(
  svg: SVGSVGElement,
  type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
  x: number,
  y: number,
  fingers = 1,
): boolean {
  const event = createEvent[type](svg, {
    cancelable: true,
    changedTouches: [{ identifier: 1, clientX: x, clientY: y }],
    touches: Array(fingers).fill({}),
  })
  fireEvent(svg, event)
  return event.defaultPrevented
}

beforeEach(() => {
  vi.useFakeTimers()
  read.mockClear()
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: WIDTH })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Reflect.deleteProperty(document.documentElement, 'clientWidth')
})

describe('reading a chart the page scrolls from', () => {
  it('lets a vertical swipe go to the page and reads nothing, however it ends', () => {
    const svg = chart()
    send(svg, 'touchStart', 180, 150)
    const refused = [140, 100, 50].map((y) => send(svg, 'touchMove', 182, y))
    vi.advanceTimersByTime(HOLD_MS * 2)
    refused.push(send(svg, 'touchMove', 300, 50), send(svg, 'touchEnd', 300, 50))
    expect(refused).toEqual([false, false, false, false, false])
    expect(read).not.toHaveBeenCalled()
  })

  it('claims a sideways slide at its first step past the slop and follows it, up and down too', () => {
    const svg = chart()
    send(svg, 'touchStart', 100, 100)
    expect(send(svg, 'touchMove', 104, 100)).toBe(false)
    expect(send(svg, 'touchMove', 110, 102)).toBe(true)
    expect(send(svg, 'touchMove', 200, 20)).toBe(true)
    expect(read.mock.calls.flat()).toEqual([110, 200])
    expect(send(svg, 'touchEnd', 200, 20)).toBe(true)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads a finger held still after the hold, not before, and then holds the page', () => {
    const svg = chart()
    send(svg, 'touchStart', 180, 100)
    vi.advanceTimersByTime(HOLD_MS - 1)
    expect(read).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(read.mock.calls.flat()).toEqual([180])
    expect(send(svg, 'touchMove', 181, 60)).toBe(true)
  })

  it('reads a tap when the finger lifts', () => {
    const svg = chart()
    send(svg, 'touchStart', 180, 100)
    expect(read).not.toHaveBeenCalled()
    expect(send(svg, 'touchEnd', 180, 100)).toBe(true)
    expect(read.mock.calls.flat()).toEqual([180])
  })

  it('does nothing with a finger that moves from a border, sideways or up, then or later', () => {
    const svg = chart()
    for (const x of [5, 15, WIDTH - 15, WIDTH - 5])
      for (const [toX, toY] of [
        [180, 100],
        [x, 40],
      ] as const) {
        send(svg, 'touchStart', x, 100)
        expect(send(svg, 'touchMove', toX, toY)).toBe(false)
        vi.advanceTimersByTime(HOLD_MS * 2)
        expect(send(svg, 'touchEnd', toX, toY)).toBe(false)
      }
    expect(read).not.toHaveBeenCalled()
  })

  it('reads the end of the chart for a tap or a hold at a border', () => {
    const svg = chart()
    for (const [x, end] of [
      [5, 0],
      [WIDTH - 5, WIDTH],
    ] as const) {
      read.mockClear()
      send(svg, 'touchStart', x, 100)
      expect(send(svg, 'touchEnd', x, 100)).toBe(true)
      expect(read.mock.calls.flat()).toEqual([end])
      read.mockClear()
      send(svg, 'touchStart', x, 100)
      vi.advanceTimersByTime(HOLD_MS)
      expect(read.mock.calls.flat()).toEqual([end])
      // Going on from there is the phone's back swipe: the page is not held.
      expect(send(svg, 'touchMove', 180, 100)).toBe(false)
      expect(send(svg, 'touchEnd', 180, 100)).toBe(false)
      expect(read).toHaveBeenCalledTimes(1)
    }
  })

  it('leaves two fingers to the browser, which zooms', () => {
    const svg = chart()
    send(svg, 'touchStart', 180, 100)
    send(svg, 'touchStart', 220, 100, 2)
    vi.advanceTimersByTime(HOLD_MS * 2)
    expect(send(svg, 'touchMove', 300, 100, 2)).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })

  it('forgets a touch the browser takes back', () => {
    const svg = chart()
    send(svg, 'touchStart', 180, 100)
    send(svg, 'touchCancel', 180, 100)
    vi.advanceTimersByTime(HOLD_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })

  it('listens to nothing on a chart that is not one of these', () => {
    const svg = chart(false)
    send(svg, 'touchStart', 180, 100)
    vi.advanceTimersByTime(HOLD_MS * 2)
    send(svg, 'touchEnd', 180, 100)
    expect(read).not.toHaveBeenCalled()
  })
})
