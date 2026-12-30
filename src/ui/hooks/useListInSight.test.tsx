import { act, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTICE_OVER_SHEETS } from '../access/signInEnded'
import { LIST_GAP_PX } from './listRoom'
import { useListInSight } from './useListInSight'
import { KEYBOARD_OPEN_ATTR } from './useKeyboardOpen'
import { REVEAL_GAP_PX } from './useFieldReveal'
import { setMotionDisabledForTests } from './motion'

const HEADER = 50
const CAPTION_AT = 200
const LIST_AT = 270
const ROW = 40
/** Where the buttons pinned to the sheet's foot start. */
const BAR_AT = 520

/** The height the sheet shows, which a test cuts as a keyboard would. */
let shown = 600
let resized: { callback: () => void; watched: Element[] }[] = []
/** Where a notice held over the sheet's foot starts. */
let noticeAt = 0

/** What a browser does when `el` changes size, which only reaches those that watch it. */
const resize = (el: Element) => act(() => resized.filter((o) => o.watched.includes(el)).forEach((o) => o.callback()))

function Sheet({ rows, highlight = -1, pinned = false }: { rows: number; highlight?: number; pinned?: boolean }) {
  const list = useRef<HTMLUListElement>(null)
  useListInSight(list, { rows, highlight })
  return (
    <div role="dialog">
      <header data-sheet-header style={{ position: 'sticky' }} />
      <form>
        <label>
          Description
          <span>
            <input />
            <ul ref={list}>
              {Array.from({ length: rows }, (_, i) => (
                <li key={i} />
              ))}
            </ul>
          </span>
        </label>
        {pinned && <div data-pinned-foot />}
      </form>
    </div>
  )
}

/** jsdom lays nothing out: each element is placed by hand, and moves up as the sheet scrolls. */
beforeEach(() => {
  shown = 600
  resized = []
  setMotionDisabledForTests(true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      watched: Element[] = []
      constructor(callback: () => void) {
        resized.push({ callback, watched: this.watched })
      }
      observe(el: Element) {
        this.watched.push(el)
      }
      disconnect() {}
    },
  )
  Element.prototype.scrollTo = function (
    this: Element,
    to?: ScrollToOptions | number,
  ) {
    this.scrollTop = (to as ScrollToOptions).top!
    this.dispatchEvent(new Event('scroll'))
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const box = (
      y: number,
      height: number,
    ) => DOMRect.fromRect({ x: 0, y, width: 300, height })
    if (this.getAttribute('role') === 'dialog') return box(0, shown)
    if (this.hasAttribute('data-held-notice')) return box(noticeAt, 59)
    if (this.hasAttribute('data-pinned-foot')) return box(BAR_AT, 80)
    if (this.tagName === 'HEADER') return box(0, HEADER)
    const up = this.closest('[role="dialog"]')?.scrollTop ?? 0
    if (this.tagName === 'LABEL') return box(CAPTION_AT - up, 66)
    if (this.tagName === 'LI') return box(LIST_AT - up + [...this.parentElement!.children].indexOf(this) * ROW, ROW)
    return box(LIST_AT - up, 224)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, 'scrollTo')
})

/** Makes a change to the page and lets those that watch its attributes hear of it. */
const changed = (change: () => void) =>
  act(() => {
    change()
    return Promise.resolve()
  })

const heightLeft = (list: Element) => Number(/([\d.]+)px/.exec((list as HTMLElement).style.maxHeight)?.[1])

describe('a list kept inside what its sheet shows', () => {
  it('is no taller than the room under its field, and the sheet stays while three rows fit', () => {
    shown = LIST_AT + LIST_GAP_PX + 3 * ROW
    const { getByRole } = render(<Sheet rows={8} />)
    expect(getByRole('dialog').scrollTop).toBe(0)
    expect(heightLeft(getByRole('list'))).toBe(3 * ROW)
  })

  it('brings the caption just under the header when three rows do not fit, and takes the room that leaves', () => {
    shown = LIST_AT + LIST_GAP_PX + 3 * ROW - 1
    const { getByRole } = render(<Sheet rows={8} />)
    const moved = CAPTION_AT - HEADER - REVEAL_GAP_PX
    expect(getByRole('dialog').scrollTop).toBe(moved)
    expect(heightLeft(getByRole('list'))).toBe(3 * ROW - 1 + moved)
  })

  it('does not move the sheet for a shorter list that fits whole', () => {
    shown = LIST_AT + LIST_GAP_PX + ROW
    const { getByRole } = render(<Sheet rows={1} />)
    expect(getByRole('dialog').scrollTop).toBe(0)
  })

  it('is fitted again when the keyboard takes room from the sheet, and as the sheet scrolls', () => {
    const { getByRole } = render(<Sheet rows={8} />)
    expect(heightLeft(getByRole('list'))).toBe(600 - LIST_AT - LIST_GAP_PX)
    shown = 400
    resize(getByRole('dialog'))
    expect(heightLeft(getByRole('list'))).toBe(400 - LIST_AT - LIST_GAP_PX)
    getByRole('dialog').scrollTo({ top: 30 })
    expect(heightLeft(getByRole('list'))).toBe(400 - LIST_AT - LIST_GAP_PX + 30)
  })

  it('ends above a notice held over the sheet, as it comes, slides, grows and goes', async () => {
    const page = document.documentElement
    const slide = document.createElement('div')
    slide.innerHTML = '<div data-held-notice></div>'
    document.body.append(slide)
    noticeAt = 500
    const { getByRole } = render(<Sheet rows={8} />)
    const list = getByRole('list')
    // One that waits under the sheets takes no room.
    expect(heightLeft(list)).toBe(600 - LIST_AT - LIST_GAP_PX)

    await changed(() => page.setAttribute(NOTICE_OVER_SHEETS, ''))
    expect(heightLeft(list)).toBe(500 - LIST_AT - LIST_GAP_PX)
    noticeAt = 480
    fireEvent.transitionEnd(slide)
    expect(heightLeft(list)).toBe(480 - LIST_AT - LIST_GAP_PX)
    noticeAt = 460
    await changed(() => page.style.setProperty('--exp-held-notice', '100px'))
    expect(heightLeft(list)).toBe(460 - LIST_AT - LIST_GAP_PX)

    await changed(() => page.removeAttribute(NOTICE_OVER_SHEETS))
    expect(heightLeft(list)).toBe(600 - LIST_AT - LIST_GAP_PX)
    page.removeAttribute('style')
    slide.remove()
  })

  it('keeps one row when the field itself is scrolled to the foot of the sheet', () => {
    const { getByRole } = render(<Sheet rows={8} />)
    shown = 200
    getByRole('dialog').scrollTo({ top: 0 })
    expect(heightLeft(getByRole('list'))).toBe(ROW)
  })

  it('glides there with motion on', () => {
    setMotionDisabledForTests(false)
    const scroll = vi.spyOn(Element.prototype, 'scrollTo')
    shown = 300
    render(<Sheet rows={8} />)
    expect(scroll).toHaveBeenCalledWith({ top: CAPTION_AT - HEADER - REVEAL_GAP_PX, behavior: 'smooth' })
  })

  it('ends above the buttons pinned to the foot of its form, unless they have stepped aside for a keyboard', async () => {
    const { getByRole } = render(<Sheet rows={8} pinned />)
    expect(heightLeft(getByRole('list'))).toBe(BAR_AT - LIST_AT - LIST_GAP_PX)
    getByRole('dialog').querySelector<HTMLElement>('[data-pinned-foot]')!.style.pointerEvents = 'none'
    await changed(() => document.documentElement.setAttribute(KEYBOARD_OPEN_ATTR, ''))
    expect(heightLeft(getByRole('list'))).toBe(600 - LIST_AT - LIST_GAP_PX)
    document.documentElement.removeAttribute(KEYBOARD_OPEN_ATTR)
  })

  it('scrolls itself to the row the arrow keys highlight, down and back up', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return [...this.parentElement!.children].indexOf(this) * ROW
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(3 * ROW)
    const { getByRole, rerender } = render(<Sheet rows={8} highlight={2} />)
    expect(getByRole('list').scrollTop).toBe(0)
    rerender(<Sheet rows={8} highlight={7} />)
    expect(getByRole('list').scrollTop).toBe(5 * ROW)
    rerender(<Sheet rows={8} highlight={0} />)
    expect(getByRole('list').scrollTop).toBe(0)
  })
})
