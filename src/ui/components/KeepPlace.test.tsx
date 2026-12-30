import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepPlace, SETTLE_FRAMES, SETTLE_MS } from './KeepPlace'

/**
 * A page of rows under a block that a redraw can make taller, which is what a screen that gains its cards does. jsdom
 * lays nothing out, so each element's place is worked out here from what is on the page at that moment: the block is
 * `CARD` tall once it has words, `late` is what came in a later redraw, and a row is 50px, less the scroll.
 */
const CARD = 290
let late: number
let scrollY: number

function Page({ live, remade = false, drink = 'Coffee' }: { live: boolean; remade?: boolean; drink?: string }) {
  return (
    <>
      <KeepPlace watch={live} />
      <div data-kind="card">{live ? 'Upcoming' : ''}</div>
      {/* A list that is built again when it changes, as the app's is: none of its elements survive the redraw. */}
      <ul key={remade ? 'remade' : 'first'}>
        {['Rent', drink, drink, 'Train'].map((words, index) => (
          <li key={index} data-row={index}>
            {words}
          </li>
        ))}
      </ul>
    </>
  )
}

const row = (index: number) => document.querySelector(`[data-row="${index}"]`)!

beforeEach(() => {
  late = 0
  scrollY = 120
  vi.useFakeTimers()
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY })
  vi.spyOn(window, 'scrollBy').mockImplementation(((options: ScrollToOptions) => {
    scrollY += options.top ?? 0
  }) as typeof window.scrollBy)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const index = Number(this.getAttribute('data-row') ?? -1)
    const card = document.querySelector('[data-kind="card"]')?.textContent ? CARD : 0
    return { top: index < 0 ? -scrollY : card + late + index * 50 - scrollY } as DOMRect
  })
  // The reader is looking at the third row, the second of two that read "Coffee".
  document.elementsFromPoint = () => [row(2), row(2).parentElement!, document.body, document.documentElement]
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

const whereTheReaderIs = () => row(2).getBoundingClientRect().top

describe('KeepPlace', () => {
  it('puts the row the reader is on back where it was when what is above it grows', () => {
    const view = render(<Page live={false} />)
    const before = whereTheReaderIs()
    view.rerender(<Page live />)
    expect(whereTheReaderIs()).toBe(before)
    expect(scrollY).toBe(120 + CARD)
  })

  it('and when it shrinks', () => {
    scrollY = 400
    const view = render(<Page live />)
    const before = whereTheReaderIs()
    view.rerender(<Page live={false} />)
    expect(whereTheReaderIs()).toBe(before)
    expect(scrollY).toBe(400 - CARD)
  })

  it('finds the row again by its words when the list was built anew, and takes the right one of two alike', () => {
    const view = render(<Page live={false} />)
    const before = whereTheReaderIs()
    view.rerender(<Page live remade />)
    expect(whereTheReaderIs()).toBe(before)
    expect(scrollY).toBe(120 + CARD)
  })

  it('leaves a reader at the top of the page there', () => {
    scrollY = 0
    const view = render(<Page live={false} />)
    view.rerender(<Page live />)
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  it('does nothing for a redraw that is not the change it watches', () => {
    const view = render(<Page live={false} />)
    late = 40
    view.rerender(<Page live={false} />)
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  it('does nothing when the place cannot be found again', () => {
    const view = render(<Page live={false} />)
    document.elementsFromPoint = () => [document.body, document.documentElement]
    view.rerender(<Page live />)
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  it('does nothing when what the reader was on is no longer on the page', () => {
    document.elementsFromPoint = () => [row(2), row(2).parentElement!]
    const view = render(<Page live={false} />)
    view.rerender(<Page live remade drink="Tea" />)
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  describe('for a moment after the change', () => {
    /** More comes in above the reader in a redraw after the change, as a card that waits for an effect does. */
    async function moreComesLate(before: () => Promise<void> | void) {
      const view = render(<Page live={false} />)
      view.rerender(<Page live />)
      const place = whereTheReaderIs()
      await before()
      late = 60
      await act(async () => {
        document.body.appendChild(document.createElement('div'))
        await Promise.resolve()
      })
      return whereTheReaderIs() - place
    }

    it('holds the place through what the screen gains in later redraws', async () => {
      expect(await moreComesLate(() => undefined)).toBe(0)
    })

    it('and no longer than that', async () => {
      expect(
        await moreComesLate(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS)
        }),
      ).toBe(60)
    })

    it.each(['wheel', 'touchstart', 'touchmove', 'keydown', 'pointerdown'])(
      'lets go as soon as the reader moves the page (%s)',
      async (move) => {
        expect(await moreComesLate(() => void window.dispatchEvent(new Event(move)))).toBe(60)
      },
    )

    it('holds on past that time until the browser has drawn its frames, as a slow device needs', async () => {
      // A device too busy to draw: time passes and no frame comes.
      const waiting: FrameRequestCallback[] = []
      vi.stubGlobal('requestAnimationFrame', (drawn: FrameRequestCallback) => waiting.push(drawn))
      vi.stubGlobal('cancelAnimationFrame', () => undefined)
      const draw = (frames: number) => {
        for (let n = 0; n < frames; n++) waiting.shift()?.(0)
      }
      expect(
        await moreComesLate(async () => {
          await vi.advanceTimersByTimeAsync(3 * SETTLE_MS)
        }),
      ).toBe(0)

      draw(SETTLE_FRAMES - 2)
      late = 90
      await act(async () => {
        document.body.appendChild(document.createElement('div'))
        await Promise.resolve()
      })
      expect(whereTheReaderIs()).toBe(row(2).getBoundingClientRect().top)
      const held = whereTheReaderIs()

      draw(2)
      late = 120
      await act(async () => {
        document.body.appendChild(document.createElement('div'))
        await Promise.resolve()
      })
      expect(whereTheReaderIs() - held).toBe(30)
      vi.unstubAllGlobals()
    })

    describe('when the browser scrolls the page itself, as WebKit does to a search box that changed size', () => {
      /** The page is thrown to its top with nothing redrawn, some time after the change. */
      const thrownToTheTop = () => {
        scrollY = 0
        window.dispatchEvent(new Event('scroll'))
      }

      it('puts a reader whose page was at rest back where they were', () => {
        const view = render(<Page live={false} />)
        view.rerender(<Page live />)
        const place = whereTheReaderIs()
        thrownToTheTop()
        expect(whereTheReaderIs()).toBe(place)
      })

      it('leaves a page that was still coasting from a flick to coast', () => {
        const view = render(<Page live={false} />)
        window.dispatchEvent(new Event('scroll'))
        view.rerender(<Page live />)
        const calls = vi.mocked(window.scrollBy).mock.calls.length
        scrollY += 40
        window.dispatchEvent(new Event('scroll'))
        expect(window.scrollBy).toHaveBeenCalledTimes(calls)
      })

      it('and no longer watches for it once the hold is over', async () => {
        const view = render(<Page live={false} />)
        view.rerender(<Page live />)
        await vi.advanceTimersByTimeAsync(SETTLE_MS)
        const calls = vi.mocked(window.scrollBy).mock.calls.length
        thrownToTheTop()
        expect(window.scrollBy).toHaveBeenCalledTimes(calls)
      })
    })

    describe('when something folds in above the reader, which changes the page with nothing redrawn', () => {
      let resized: (() => void) | null
      beforeEach(() => {
        resized = null
        vi.stubGlobal(
          'ResizeObserver',
          class {
            private readonly tell: () => void
            constructor(tell: () => void) {
              this.tell = tell
            }
            observe() {
              resized = this.tell
            }
            disconnect() {
              resized = null
            }
          },
        )
      })
      afterEach(() => void vi.unstubAllGlobals())

      it('holds the place at every step of it, and no longer than the moment', async () => {
        const view = render(<Page live={false} />)
        view.rerender(<Page live />)
        const place = whereTheReaderIs()
        for (const height of [20, 55, 89]) {
          late = height
          resized?.()
          expect(whereTheReaderIs()).toBe(place)
        }
        await vi.advanceTimersByTimeAsync(SETTLE_MS)
        expect(resized).toBeNull()
      })

      it('leaves a page that was still coasting from a flick to coast', () => {
        const view = render(<Page live={false} />)
        window.dispatchEvent(new Event('scroll'))
        view.rerender(<Page live />)
        expect(resized).toBeNull()
      })

      it('follows a finger that was on the screen already when it starts to drag', () => {
        const view = render(<Page live={false} />)
        window.dispatchEvent(new Event('touchstart'))
        view.rerender(<Page live />)
        const held = scrollY
        window.dispatchEvent(new Event('touchmove'))
        scrollY += 30
        window.dispatchEvent(new Event('scroll'))
        resized?.()
        expect(scrollY).toBe(held + 30)
      })
    })

    it('lets go when the app is closed', async () => {
      const view = render(<Page live={false} />)
      view.rerender(<Page live />)
      const calls = vi.mocked(window.scrollBy).mock.calls.length
      view.unmount()
      late = 60
      document.body.appendChild(document.createElement('div'))
      await Promise.resolve()
      expect(window.scrollBy).toHaveBeenCalledTimes(calls)
    })
  })
})
