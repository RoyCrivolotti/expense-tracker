import { act, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import {
  clearOfCovers,
  PHONE_LAYOUT,
  REVEAL_EDGE_GAP_PX,
  REVEAL_GAP_PX,
  REVEAL_GLIDE_MS,
  REVEAL_PEEK_PX,
  revealTop,
  useFieldReveal,
} from './useFieldReveal'
import { setMotionDisabledForTests } from './motion'

/** Where the sheet's top edge is drawn on screen. */
const SHEET_TOP = 100

/**
 * jsdom lays nothing out, so every element is placed by hand: `data-y` is where it sits in the sheet's content and
 * `data-h` its height, and its rect moves up as the sheet scrolls, the way a browser's would.
 */
function placeElements(scroller: () => HTMLElement | null) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const sheet = scroller()
    if (this === sheet) return DOMRect.fromRect({ x: 0, y: SHEET_TOP, width: 375, height: 300 })
    const y = Number((this as HTMLElement).dataset.y ?? 0)
    const h = Number((this as HTMLElement).dataset.h ?? 40)
    const pinned = (this as HTMLElement).dataset.pinned
    const top = pinned !== undefined ? SHEET_TOP + Number(pinned) : SHEET_TOP + y - (sheet?.scrollTop ?? 0)
    return DOMRect.fromRect({ x: 0, y: top, width: 375, height: h })
  })
  // jsdom gives every element an empty rect list, which reads as "not rendered".
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [this.getBoundingClientRect()]) as unknown as DOMRectList
  })
}

/** Where the amount's box and field sit and how tall they are: usual, tall, or too tall to fit with Description. */
const AMOUNT_AT = {
  usual: { label: { y: 200, h: 70 }, input: { y: 224, h: 46 } },
  near: { label: { y: 200, h: 70 }, input: { y: 224, h: 52 } },
  // So tall that, shown whole, it would leave Description below the 300px the sheet shows.
  far: { label: { y: 60, h: 220 }, input: { y: 84, h: 196 } },
}

function amountAt(
  tall: 'near' | 'far' | false,
  part: 'label' | 'input',
) {
  const { y, h } = AMOUNT_AT[tall || 'usual'][part]
  return { 'data-y': y, 'data-h': h }
}

/** The box, and three suggestions of this height open under it, or none at 0. */
function Description({ suggestions }: { suggestions: number }) {
  const at = { 'aria-label': 'Description', 'data-y': 314, 'data-h': 46 }
  if (suggestions === 0) return <input {...at} />
  return (
    <>
      <input {...at} role="combobox" aria-controls="list" aria-expanded />
      <ul id="list" data-y="370">
        {[0, 1, 2].map((i) => (
          <li key={i} data-y={370 + i * suggestions} data-h={suggestions} />
        ))}
      </ul>
    </>
  )
}

function Sheet({
  enabled = true,
  cover = false,
  header = 'none',
  tallChips = false,
  tallAmount = false,
  suggestions = 0,
}: {
  enabled?: boolean
  cover?: boolean
  header?: 'none' | 'scrolls' | 'sticks'
  /** A row of chips between Category and Notes taller than the sheet shows. */
  tallChips?: boolean
  /** An amount field taller than usual, as the payment sheet's large amount, close above Description or further. */
  tallAmount?: 'near' | 'far' | false
  /** How tall each of three suggestions open under Description is; none are open at 0. */
  suggestions?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  useFieldReveal(ref, enabled)
  const notesAt = tallChips ? 800 : 470
  return (
    <div ref={ref} data-testid="sheet" role="dialog">
      {header === 'sticks' ? (
        <header data-sheet-header data-h="50" data-pinned="0" style={{ position: 'sticky' }}>
          Edit transaction
        </header>
      ) : null}
      {header === 'scrolls' ? (
        <header data-sheet-header data-y="0" data-h="50">
          Edit transaction
        </header>
      ) : null}
      {cover ? (
        <section
          data-reveal-cover
          data-y="50"
          data-h="40"
          data-pinned={header === 'sticks' ? '50' : '0'}
          style={{ position: 'sticky' }}
        >
          From your bank
        </section>
      ) : null}
      <label {...amountAt(tallAmount, 'label')}>
        Amount
        <input aria-label="Amount" {...amountAt(tallAmount, 'input')} />
      </label>
      <label data-y="290" data-h="70">
        Description
        <Description suggestions={suggestions} />
      </label>
      <label data-y="380" data-h="70">
        Category
        <select aria-label="Category" data-y="404" data-h="46">
          <option>Groceries</option>
        </select>
      </label>
      <input hidden aria-label="Hidden" data-y="0" />
      <label data-y={notesAt} data-h="70">
        Notes
        <textarea aria-label="Notes" data-y={notesAt + 24} data-h="46" />
      </label>
    </div>
  )
}

/** Marks `<html>` the way useKeyboardOpen does; the hook hears it through a MutationObserver, a microtask later. */
async function keyboard(open: boolean) {
  await act(async () => {
    document.documentElement.toggleAttribute('data-keyboard-open', open)
    await Promise.resolve()
  })
}

function focus(el: HTMLElement) {
  act(() => el.focus())
  act(() => void vi.advanceTimersByTime(0))
}

let sheet: HTMLElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  placeElements(() => sheet)
})

afterEach(() => {
  document.documentElement.removeAttribute('data-keyboard-open')
  setMotionDisabledForTests(true)
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'matchMedia')
  sheet = null
})

function open(
  props: {
    enabled?: boolean
    cover?: boolean
    header?: 'none' | 'scrolls' | 'sticks'
    tallChips?: boolean
    tallAmount?: 'near' | 'far' | false
  } = {},
) {
  const view = render(<Sheet {...props} />)
  sheet = view.getByTestId('sheet')
  return view
}

describe('useFieldReveal', () => {
  it('moves the field to the top when the keyboard arrives, its caption clear of the status bar’s blur', async () => {
    const { getByLabelText } = open()
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(0)

    await keyboard(true)
    // Amount is the first field: nothing above it has to stay in sight.
    expect(sheet!.scrollTop).toBe(200 - REVEAL_EDGE_GAP_PX)
  })

  it('leaves the middle of the field above in sight, or the keyboard’s up arrow could not reach it', async () => {
    const { getByLabelText } = open()
    await keyboard(true)
    focus(getByLabelText('Description'))
    // Its own caption would put it at 278; Amount's middle (224 + 23) has to stay REVEAL_PEEK_PX inside the edge.
    expect(sheet!.scrollTop).toBe(224 + 23 - REVEAL_PEEK_PX)
    expect(sheet!.scrollTop).toBeLessThan(290 - REVEAL_EDGE_GAP_PX)
  })

  it('keeps the field above in sight while three suggestions under this one fit, and gives it up where they do not', async () => {
    const { getByLabelText, getByTestId, rerender } = render(<Sheet suggestions={50} />)
    sheet = getByTestId('sheet')
    focus(getByLabelText('Description'))
    await keyboard(true)
    const kept = 224 + 23 - REVEAL_PEEK_PX
    expect(sheet.scrollTop).toBe(kept)
    await keyboard(false)

    // Three rows of 60 take more than the 157 left there, so the caption goes to the top, where the list puts it.
    rerender(<Sheet suggestions={60} />)
    await keyboard(true)
    expect(sheet.scrollTop).toBe(290 - REVEAL_EDGE_GAP_PX)
  })

  it('skips a select when finding the field above, as the keyboard’s arrows do', async () => {
    const { getByLabelText } = open()
    await keyboard(true)
    focus(getByLabelText('Notes'))
    // The field above Notes for the arrows is Description, not Category.
    expect(sheet!.scrollTop).toBe(314 + 23 - REVEAL_PEEK_PX)
  })

  it('moves again each time focus moves to another field while the keyboard stays up', async () => {
    const { getByLabelText } = open()
    await keyboard(true)
    focus(getByLabelText('Description'))
    const first = sheet!.scrollTop
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(200 - REVEAL_EDGE_GAP_PX)
    expect(sheet!.scrollTop).not.toBe(first)
  })

  it('starts the fields below a line that sticks to the top while the keyboard is up', async () => {
    const { getByLabelText } = open({ cover: true })
    await keyboard(true)
    focus(getByLabelText('Amount'))
    // The line covers the sheet's first 40px, so the caption lands a small gap below it.
    expect(sheet!.scrollTop).toBe(200 - 40 - REVEAL_GAP_PX)
  })

  it('starts the fields below the sheet header while it sticks, so Close stays in sight', async () => {
    const { getByLabelText } = open({ header: 'sticks' })
    await keyboard(true)
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(200 - 50 - REVEAL_GAP_PX)
  })

  it('starts the fields below the lower of a sticking header and the line under it', async () => {
    const { getByLabelText } = open({ header: 'sticks', cover: true })
    await keyboard(true)
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(200 - 90 - REVEAL_GAP_PX)
  })

  it('takes no room for a header that scrolls with the fields', async () => {
    const { getByLabelText } = open({ header: 'scrolls' })
    await keyboard(true)
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(200 - REVEAL_EDGE_GAP_PX)
  })

  it('lets the field above go out of sight rather than leave the field below what the sheet shows', async () => {
    const { getByLabelText } = open({ tallChips: true })
    await keyboard(true)
    focus(getByLabelText('Notes'))
    // Keeping the middle of Description in sight would leave Notes 500px further down, past the sheet's 300px.
    expect(sheet!.scrollTop).toBe(800 - REVEAL_EDGE_GAP_PX)
  })

  it('shows a tall field above whole, its box just under the header, so the up arrow can go back to it', async () => {
    const { getByLabelText } = open({ header: 'sticks', tallAmount: 'near' })
    await keyboard(true)
    focus(getByLabelText('Description'))
    // The amount's box starts at 200: it goes just under the 50px header, with Description whole below it.
    expect(sheet!.scrollTop).toBe(200 - 50)
  })

  it('scrolls a tall field above wholly under the header only when it and the field cannot both fit', async () => {
    const { getByLabelText } = open({ header: 'sticks', tallAmount: 'far' })
    await keyboard(true)
    focus(getByLabelText('Description'))
    // Whole, the amount would leave Description's foot at 350, past the 300px the sheet shows. Description's own place
    // (290 - 50 - 12 = 228) would leave the last 2px of the amount's box (60 to 280) showing, so it goes to 280 - 50.
    expect(sheet!.scrollTop).toBe(230)
  })

  it('keeps the middle of a usual field above in sight as before', async () => {
    const { getByLabelText } = open({ header: 'sticks' })
    await keyboard(true)
    focus(getByLabelText('Description'))
    expect(sheet!.scrollTop).toBe(224 + 23 - 50 - REVEAL_PEEK_PX)
  })

  it('moves nothing without the keyboard: a hardware keyboard, a desktop, or a field focused by Tab', () => {
    const { getByLabelText } = open()
    focus(getByLabelText('Description'))
    expect(sheet!.scrollTop).toBe(0)
  })

  it('moves the field on a phone-sized screen, and nothing where the sheet is a dialog, as with an iPad keyboard', async () => {
    const media = installFakeMatchMedia((query) => query === PHONE_LAYOUT)
    const { getByLabelText } = open()
    await keyboard(true)
    focus(getByLabelText('Amount'))
    expect(sheet!.scrollTop).toBe(200 - REVEAL_EDGE_GAP_PX)

    sheet!.scrollTop = 0
    media.setMatching(() => false)
    focus(getByLabelText('Description'))
    expect(sheet!.scrollTop).toBe(0)
  })

  it('moves nothing for a control that opens no keyboard', async () => {
    const { getByLabelText } = open()
    await keyboard(true)
    focus(getByLabelText('Category'))
    expect(sheet!.scrollTop).toBe(0)
  })

  it('does nothing while switched off, as a leaving sheet is', async () => {
    const { getByLabelText } = open({ enabled: false })
    await keyboard(true)
    focus(getByLabelText('Description'))
    expect(sheet!.scrollTop).toBe(0)
  })

  it('glides with motion on, follows the field while it moves, and lands exactly', async () => {
    setMotionDisabledForTests(false)
    let now = 0
    const frames: FrameRequestCallback[] = []
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => frames.push(fn))
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => frames.splice(0))
    const tick = (ms: number) => {
      now += ms
      frames.splice(0).forEach((fn) => fn(now))
    }

    const { getByLabelText } = open()
    focus(getByLabelText('Amount'))
    await keyboard(true)
    tick(16)
    const partway = sheet!.scrollTop
    expect(partway).toBeGreaterThan(0)
    expect(partway).toBeLessThan(200 - REVEAL_EDGE_GAP_PX)

    // Something above folds away mid-glide: the field moves up 60px and the glide follows it there.
    getByLabelText('Amount').closest('label')!.dataset.y = '140'
    tick(REVEAL_GLIDE_MS)
    expect(sheet!.scrollTop).toBe(140 - REVEAL_EDGE_GAP_PX)
    expect(frames).toHaveLength(0)
  })

  it('stops gliding when a finger lands on the sheet or the keyboard goes', async () => {
    setMotionDisabledForTests(false)
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => frames.push(fn))
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => void frames.splice(0))

    const { getByLabelText } = open()
    focus(getByLabelText('Amount'))
    await keyboard(true)
    expect(frames).toHaveLength(1)
    act(() => void sheet!.dispatchEvent(new Event('touchstart')))
    expect(frames).toHaveLength(0)

    await keyboard(false)
    await keyboard(true)
    expect(frames).toHaveLength(1)
    await keyboard(false)
    expect(frames).toHaveLength(0)
  })

  it('stops listening once unmounted', async () => {
    const { getByLabelText, unmount } = open()
    const field = getByLabelText('Amount')
    focus(field)
    const scroller = sheet!
    unmount()
    document.body.appendChild(scroller)
    await keyboard(true)
    expect(scroller.scrollTop).toBe(0)
    scroller.remove()
  })
})

describe('revealTop', () => {
  it('is never above the start of the sheet', () => {
    const scroller = document.createElement('div')
    const field = document.createElement('input')
    field.dataset.y = '4'
    scroller.appendChild(field)
    document.body.appendChild(scroller)
    sheet = scroller
    expect(revealTop(field, scroller)).toBe(0)
    scroller.remove()
  })

  it('keeps no field above in sight for one the keyboard’s arrows do not stop at', () => {
    const scroller = document.createElement('div')
    const above = document.createElement('input')
    above.dataset.y = '100'
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    editable.dataset.y = '300'
    scroller.append(above, editable)
    document.body.appendChild(scroller)
    sheet = scroller
    expect(revealTop(editable, scroller)).toBe(300 - REVEAL_EDGE_GAP_PX)
    scroller.remove()
  })
})

describe('clearOfCovers', () => {
  it('moves something placed under a sticking header down below it', () => {
    const { getByText } = open({ header: 'sticks' })
    act(() => void (sheet!.scrollTop = 200))
    // Amount's caption is at the sheet's top edge, under the 50px header.
    clearOfCovers(getByText('Amount', { selector: 'label' }))
    expect(sheet!.scrollTop).toBe(200 - 50 - REVEAL_GAP_PX)
  })

  it('leaves alone what is already clear of the header', () => {
    const { getByText } = open({ header: 'sticks' })
    act(() => void (sheet!.scrollTop = 100))
    clearOfCovers(getByText('Amount', { selector: 'label' }))
    expect(sheet!.scrollTop).toBe(100)
  })

  it('moves nothing when nothing sticks, as without a keyboard', () => {
    const { getByText } = open({ header: 'scrolls' })
    act(() => void (sheet!.scrollTop = 200))
    clearOfCovers(getByText('Amount', { selector: 'label' }))
    expect(sheet!.scrollTop).toBe(200)
  })
})

describe('useFieldReveal, when something in the sheet changes size', () => {
  /** Stands in for the browser's ResizeObserver; `resize()` reports a change to every observer made. */
  function stubResizeObserver() {
    const observers: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly report: () => void
        constructor(report: () => void) {
          this.report = report
          observers.push(report)
        }
        observe() {}
        disconnect() {}
      },
    )
    return { resize: () => act(() => observers.forEach((report) => report())) }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('places the field again while the keyboard is up, as the sheet grows or the header takes its pinned height', async () => {
    const { resize } = stubResizeObserver()
    const { getByLabelText } = open({ header: 'sticks' })
    await keyboard(true)
    focus(getByLabelText('Description'))
    const placed = sheet!.scrollTop
    act(() => void (sheet!.scrollTop = 0))
    resize()
    expect(sheet!.scrollTop).toBe(placed)
  })

  it('moves nothing without the keyboard', () => {
    const { resize } = stubResizeObserver()
    open({ header: 'sticks' })
    act(() => void (sheet!.scrollTop = 40))
    resize()
    expect(sheet!.scrollTop).toBe(40)
  })
})
