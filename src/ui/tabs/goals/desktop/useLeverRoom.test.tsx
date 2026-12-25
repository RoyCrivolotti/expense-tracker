import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { useLeverRoom } from './useLeverRoom'
import styles from './planDesktop.module.css'

function Bar({ levers = 5, figure = '500' }: { levers?: number; figure?: string }) {
  const bar = useRef<HTMLDivElement>(null)
  useLeverRoom(bar)
  return (
    <div ref={bar} data-testid="bar">
      {Array.from({ length: levers }, (_, i) => (
        <div key={i} className={styles.lever}>
          <span className={styles.leverLabel}>Monthly investing</span>
          <label className={styles.leverValue}>{figure} €</label>
        </div>
      ))}
    </div>
  )
}

/** Stands in for the browser's ResizeObserver: `resized()` answers as it would when the bar's size changes. */
function observeBySize() {
  const seen = { resized: () => {}, disconnect: vi.fn() }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(answer: () => void) {
        seen.resized = answer
      }
      observe() {}
      disconnect = seen.disconnect
    },
  )
  return seen
}

const nextFrame = () => new Promise((done) => requestAnimationFrame(() => done(null)))

/**
 * Lays the bar out as a browser would, in jsdom: every element `width()` px wide, and a name or figure as wide as the
 * px `need` gives it, so a row cuts it where `need` is more than the width.
 */
function layOut(need: (part: HTMLElement) => number) {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(990)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains(styles.leverLabel ?? '') || this.classList.contains(styles.leverValue ?? '')
      ? need(this)
      : 0
  })
  return width
}

describe('the levers bar’s room for one row', () => {
  beforeEach(() => {
    document.documentElement.style.fontSize = '16px'
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.documentElement.style.fontSize = ''
  })

  it('keeps one row where nothing in it is cut, and leaves the wrapped columns their usual width', () => {
    layOut(() => 900)
    const { getByTestId } = render(<Bar />)
    expect(getByTestId('bar').dataset.room).toBe('row')
    expect(getByTestId('bar').style.getPropertyValue('--lever-least')).toBe('')
  })

  it('wraps where a name is cut by as little as a pixel, and tries the row again only past the cut', async () => {
    const size = observeBySize()
    const width = layOut(() => 993)
    const { getByTestId, unmount } = render(<Bar />)
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    // Cut by 3px at 990: still wrapped at 993, which is no wider than 990 by more than the cut.
    width.mockReturnValue(993)
    size.resized()
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    // At 994 the row is tried again, and nothing in it is cut now.
    width.mockReturnValue(994)
    size.resized()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('row')
    unmount()
    expect(size.disconnect).toHaveBeenCalled()
  })

  it('gives a wrapped column the width of the widest figure the row cut, so the figure is whole there', () => {
    layOut((part) => (part.classList.contains(styles.leverValue ?? '') ? 1012 : 900))
    const { getByTestId } = render(<Bar />)
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    expect(getByTestId('bar').style.getPropertyValue('--lever-least')).toBe('1012px')
  })

  it('decides again when a figure changes though the bar keeps its size, and forgets the cut it saw', async () => {
    observeBySize()
    layOut((part) => (part.classList.contains(styles.leverValue ?? '') && part.textContent.length > 8 ? 1100 : 900))
    const { getByTestId, rerender } = render(<Bar />)
    expect(getByTestId('bar').dataset.room).toBe('row')
    // A long figure typed in: cut in the row, so the levers wrap.
    rerender(<Bar figure="9.999.999.999" />)
    await nextFrame()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    // Short again at the same width: what was cut fits, and the row comes back.
    rerender(<Bar figure="500" />)
    await nextFrame()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('row')
    expect(getByTestId('bar').style.getPropertyValue('--lever-least')).toBe('')
  })

  it('forgets the cut with another number of levers or another text size', async () => {
    const size = observeBySize()
    let cut = true
    layOut(() => (cut ? 993 : 900))
    const { getByTestId, rerender } = render(<Bar />)
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    // A lever fewer: four columns give each name the room it lacked.
    cut = false
    rerender(<Bar levers={4} />)
    await nextFrame()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('row')
    // Larger text cuts again; then the usual size, at the same width, fits again without the bar growing.
    cut = true
    document.documentElement.style.fontSize = '24px'
    size.resized()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('wrap')
    cut = false
    document.documentElement.style.fontSize = '16px'
    size.resized()
    await nextFrame()
    expect(getByTestId('bar').dataset.room).toBe('row')
  })

  it('stops deciding once the bar is gone', async () => {
    const size = observeBySize()
    layOut(() => 900)
    const { getByTestId, unmount } = render(<Bar />)
    const element = getByTestId('bar')
    unmount()
    element.setAttribute('data-room', 'gone')
    size.resized()
    await nextFrame()
    expect(element.dataset.room).toBe('gone')
  })
})
