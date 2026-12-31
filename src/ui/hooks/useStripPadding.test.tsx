import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stripPadding, useStripPadding } from './useStripPadding'

/** The words of the Analytics grouping bar, about as wide as the app's font draws them at 13.5px. */
const GROUPINGS = [60, 94, 35, 75]
const strip = (
  labels: number[],
  room: number,
  rem = 16,
) => ({
  labels: labels.map((label) => (label * rem) / 16),
  inset: 0.2 * rem,
  gap: 0.2 * rem,
  borders: 0,
  room,
  veil: 0,
  leastWidth: 44,
  rem,
})

/** How much of its words the option crossing the edge shows, or null where every option is whole. */
function drawn(
  given: ReturnType<typeof strip>,
  padding: number,
) {
  let left = given.inset
  for (const [index, label] of given.labels.entries()) {
    const width = Math.max(given.leastWidth, label + 2 * padding * given.rem)
    const end = index === given.labels.length - 1 ? given.room - given.inset : given.room - given.veil
    if (left + width > end) return (given.room - given.veil - left - (width - label) / 2) / label
    left += width + given.gap
  }
  return null
}

describe('stripPadding', () => {
  it('keeps the usual padding where there is room for it', () => {
    expect(stripPadding(strip(GROUPINGS, 600))).toBeCloseTo(0.75)
  })

  it('tightens the options by as little as lets all of them show', () => {
    const narrow = strip(GROUPINGS, 343)
    const padding = stripPadding(narrow)
    expect(padding).toBeLessThan(0.68)
    expect(drawn(narrow, padding)).toBeNull()
    expect(drawn(narrow, padding + 0.025)).not.toBeNull()
  })

  it('leaves a third to two thirds of the words at the edge showing, where they do not fit', () => {
    for (const rem of [16, 20, 24]) {
      for (let room = 280; room <= 400; room += 1) {
        const given = strip(GROUPINGS, room, rem)
        const shown = drawn(given, stripPadding(given))
        if (shown === null) continue
        expect(shown, `${room}px at ${rem}px a rem`).toBeGreaterThan(0.33)
        expect(shown, `${room}px at ${rem}px a rem`).toBeLessThan(0.68)
      }
    }
  })

  it('counts the edge from where a fade or an arrow covers it, unless every option fits', () => {
    const veiled = { ...strip(GROUPINGS, 300), veil: 16 }
    const shown = drawn(veiled, stripPadding(veiled))
    expect(shown).toBeGreaterThan(0.33)
    expect(shown).toBeLessThan(0.68)
    expect(stripPadding({ ...strip(GROUPINGS, 600), veil: 16 })).toBeCloseTo(0.75)
  })

  it('counts an option held to its least width at that width', () => {
    // Three options of 44px fit 150px; at their words' width alone there would be room for more padding than there is.
    expect(drawn(strip([10, 10, 10], 150), stripPadding(strip([10, 10, 10], 150)))).toBeNull()
  })
})

describe('useStripPadding', () => {
  beforeEach(() => {
    document.documentElement.style.fontSize = '16px'
  })
  afterEach(() => {
    document.documentElement.style.fontSize = ''
    vi.restoreAllMocks()
  })

  function Strip() {
    const ref = useRef<HTMLDivElement>(null)
    useStripPadding(ref, 'One\nTwo')
    return (
      <div ref={ref} data-testid="strip">
        <button>One</button>
        <button>Two</button>
      </div>
    )
  }
  const paddingOf = (element: HTMLElement) => element.style.getPropertyValue('--strip-padding')

  /** jsdom lays nothing out: every strip is this wide, and every option's words 60px. */
  function layOut(room: number) {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(room)
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 60, 16))
  }

  it('sets the padding from the widths the browser gives', () => {
    layOut(400)
    const view = render(<Strip />)
    expect(paddingOf(view.getByTestId('strip'))).toBe('0.750rem')
    view.unmount()

    layOut(160)
    expect(paddingOf(render(<Strip />).getByTestId('strip'))).toBe('0.600rem')
  })

  it('measures again when the strip changes size or the font arrives, and not once it has gone', async () => {
    let resized = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect = disconnect
      },
    )
    let fontArrives = () => {}
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise<void>((resolve) => (fontArrives = resolve)) },
    })
    try {
      layOut(400)
      const view = render(<Strip />)
      const element = view.getByTestId('strip')
      layOut(160)
      resized()
      expect(paddingOf(element)).toBe('0.600rem')

      view.unmount()
      expect(disconnect).toHaveBeenCalled()
      layOut(400)
      fontArrives()
      await Promise.resolve()
      expect(paddingOf(element)).toBe('0.600rem')
    } finally {
      vi.unstubAllGlobals()
      Reflect.deleteProperty(document, 'fonts')
    }
  })

  it('leaves the stylesheet’s own padding where nothing is laid out', () => {
    expect(paddingOf(render(<Strip />).getByTestId('strip'))).toBe('')
  })
})
