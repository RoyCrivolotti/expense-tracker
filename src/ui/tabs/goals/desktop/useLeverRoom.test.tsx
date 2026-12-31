import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { useLeverRoom } from './useLeverRoom'
import styles from './planDesktop.module.css'

const NAMES = ['Monthly investing', 'Real return', 'Horizon', 'House purchase', 'Starting invested']

function Bar({ figure = '500', names = NAMES }: { figure?: string; names?: string[] }) {
  const bar = useRef<HTMLDivElement>(null)
  useLeverRoom(bar)
  return (
    <>
      <div ref={bar} data-testid="bar">
        <div className={styles.leverGrid}>
          {names.map((name, i) => (
            <div key={name} className={styles.lever}>
              <div className={styles.leverHead}>
                <span className={styles.leverLabel}>{name}</span>
              </div>
              <label className={styles.leverValue}>
                <input aria-label={name} value={i === 0 ? figure : '7'} onChange={() => {}} />
                <span>€</span>
              </label>
              <input type="range" aria-label={`${name} slider`} />
            </div>
          ))}
        </div>
      </div>
      <button type="button">Outside</button>
    </>
  )
}

/** The width of the levers' grid and of a character, which a test changes as a window and a font do. */
const screen = { room: 700, character: 7 }

/** Gives jsdom the widths a browser would: a name or a field as wide as its text, the grid as wide as the screen says. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    const text = this instanceof HTMLInputElement ? this.value : this.textContent
    return text.length * screen.character
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains(styles.leverGrid ?? '') ? screen.room : this.textContent.length * 7
    return { width } as DOMRect
  })
}

/** Stands in for the browser's ResizeObserver: `resized()` answers as it would when the bar's size changes. */
function observeSize() {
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

const resizeTo = (room: number) => {
  screen.room = room
  fireEvent(window, new Event('resize'))
}
/** Lets the mutation observer answer, which a browser does before it paints. */
const settled = () => act(async () => Promise.resolve())
const nextFrame = () => act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))))

describe('the levers bar’s room for one row', () => {
  beforeEach(() => {
    Object.assign(screen, { room: 700, character: 7 })
    vi.stubGlobal('innerHeight', 800)
    document.documentElement.style.fontSize = '16px'
    layOut()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.documentElement.style.fontSize = ''
  })

  it('keeps one row where its text fits, held to both edges, with a column for each lever', () => {
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    expect(bar.dataset.room).toBe('row')
    expect(bar.dataset.stuck).toBe('edges')
    expect(bar.style.getPropertyValue('--lever-columns').match(/minmax/g)).toHaveLength(5)
  })

  it('wraps where the row would cut something, lets the page carry the bar, and keeps a wrapped column wide enough', () => {
    screen.room = 300
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    expect(bar.dataset.room).toBe('wrap')
    expect(bar.dataset.stuck).toBeUndefined()
    // "Monthly investing" and "Starting invested" are 17 characters, and a pixel.
    expect(bar.style.getPropertyValue('--lever-least')).toBe('120px')
  })

  it('changes rows at the same width whichever way the window is resized, with no frame between', () => {
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    const widths = Array.from({ length: 300 }, (_, i) => 300 + i)
    const rowsAt = (list: number[]) =>
      list.map((width) => {
        resizeTo(width)
        return bar.dataset.room
      })
    const wider = rowsAt(widths)
    const narrower = rowsAt([...widths].reverse()).reverse()
    expect(narrower).toEqual(wider)
    expect(wider.filter((room, i) => i > 0 && room !== wider[i - 1])).toEqual(['row'])
  })

  it('decides again when a figure is typed or a lever comes, though the bar keeps its size', async () => {
    const { getByTestId, rerender } = render(<Bar />)
    const bar = getByTestId('bar')
    rerender(<Bar figure={'9'.repeat(60)} />)
    await settled()
    expect(bar.dataset.room).toBe('wrap')
    expect(bar.style.getPropertyValue('--lever-least')).toBe('428px')
    rerender(<Bar />)
    await settled()
    expect(bar.dataset.room).toBe('row')
    rerender(<Bar names={[...NAMES, ...NAMES.map((name) => `${name} too`)]} />)
    await settled()
    expect(bar.dataset.room).toBe('wrap')
  })

  it('decides again as fonts land, on their way at the start or asked for later, and not once it has gone', async () => {
    // Without `loadingdone`, which Safari never fires.
    const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() })
    const load = () => {
      let land = () => {}
      fonts.ready = new Promise((done) => {
        land = done
      })
      fonts.dispatchEvent(new Event('loading'))
      return async () => {
        land()
        await fonts.ready
      }
    }
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
    try {
      const landFirst = load()
      const { getByTestId, unmount } = render(<Bar />)
      const bar = getByTestId('bar')
      screen.character = 14
      expect(bar.dataset.room).toBe('row')
      await landFirst()
      expect(bar.dataset.room).toBe('wrap')
      const landSecond = load()
      screen.character = 7
      await landSecond()
      expect(bar.dataset.room).toBe('row')
      const landThird = load()
      unmount()
      screen.character = 14
      await landThird()
      expect(bar.dataset.room).toBe('row')
    } finally {
      Reflect.deleteProperty(document, 'fonts')
    }
  })

  it('decides again in the next frame when only the text size changed', async () => {
    const size = observeSize()
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    screen.character = 14
    size.resized()
    expect(bar.dataset.room).toBe('row')
    await nextFrame()
    expect(bar.dataset.room).toBe('wrap')
  })

  it('writes nothing where nothing changed, since a write can move the page in Safari’s engine', () => {
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    const attribute = vi.spyOn(bar, 'setAttribute')
    const property = vi.spyOn(bar.style, 'setProperty')
    resizeTo(701)
    expect(attribute).not.toHaveBeenCalled()
    expect(property).not.toHaveBeenCalled()
  })

  it('is held to the bottom edge only on a screen tall enough in the page’s own text size', () => {
    const { getByTestId } = render(<Bar />)
    const bar = getByTestId('bar')
    document.documentElement.style.fontSize = '17.6px'
    resizeTo(700)
    expect(bar.dataset.stuck).toBe('top')
    vi.stubGlobal('innerHeight', 879)
    resizeTo(700)
    expect(bar.dataset.stuck).toBe('top')
    vi.stubGlobal('innerHeight', 880)
    resizeTo(700)
    expect(bar.dataset.stuck).toBe('edges')
  })

  it('stays where it is while focus is inside, so the field being typed in does not leave the screen', async () => {
    const { getByTestId, getByLabelText, getByRole, rerender } = render(<Bar />)
    const bar = getByTestId('bar')
    getByLabelText('Monthly investing').focus()
    rerender(<Bar figure={'9'.repeat(60)} />)
    await settled()
    expect(bar.dataset.room).toBe('wrap')
    expect(bar.dataset.stuck).toBe('edges')
    // To another lever's field it is still inside.
    getByLabelText('Horizon').focus()
    expect(bar.dataset.stuck).toBe('edges')
    getByRole('button', { name: 'Outside' }).focus()
    expect(bar.dataset.stuck).toBeUndefined()
  })

  it('keeps its columns while a slider is dragged, and decides as it is let go', () => {
    const { getByTestId, getByLabelText } = render(<Bar />)
    const bar = getByTestId('bar')
    fireEvent.pointerDown(getByLabelText('Horizon slider'))
    resizeTo(300)
    expect(bar.dataset.room).toBe('row')
    fireEvent.pointerUp(window)
    expect(bar.dataset.room).toBe('wrap')
    // A press on a field is not a drag.
    fireEvent.pointerDown(getByLabelText('Horizon'))
    resizeTo(700)
    expect(bar.dataset.room).toBe('row')
  })

  it('stops with the bar', () => {
    const size = observeSize()
    const { getByTestId, unmount } = render(<Bar />)
    const bar = getByTestId('bar')
    unmount()
    expect(size.disconnect).toHaveBeenCalled()
    resizeTo(300)
    expect(bar.dataset.room).toBe('row')
  })
})
