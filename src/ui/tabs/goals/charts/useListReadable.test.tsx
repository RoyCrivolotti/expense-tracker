import { act, renderHook } from '@testing-library/react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { READABLE_MARGIN, listRows, pinnedBottom, pinnedTop, rowsInside, useListReadable } from './useListReadable'

/**
 * A phone 812px tall: a header of 60px under a status bar of `statusBar`, a tab bar of 64px over a home indicator of
 * `home`, and a list whose rows are where each test puts them. Every figure is a CSS pixel.
 */
const SCREEN = 812

interface Scene {
  statusBar: number
  home: number
  /** The top of each row: the year heading first, then the lines; each is 20px tall. */
  rows: number[]
}

let scene: Scene
let frames: FrameRequestCallback[] = []

/** Runs the frames the hook asked for, as the browser would at the next paint. */
function nextFrame() {
  const due = frames
  frames = []
  for (const cb of due) cb(0)
}

function rect(
  top: number,
  height: number,
): DOMRect {
  return { top, bottom: top + height, height, left: 0, right: 300, width: 300 } as DOMRect
}

/** The list: a year heading and a row per line, as the legend draws them, with a breakdown under them. */
function makeList(lines: number): HTMLDivElement {
  document.body.innerHTML = ''
  const wrap = document.createElement('div')
  wrap.innerHTML = `<p>2040</p><ul>${'<li>Plan 1,2M €</li>'.repeat(lines)}</ul><div><p>Breakdown</p></div>`
  document.body.append(wrap)
  return wrap
}

beforeEach(() => {
  scene = { statusBar: 0, home: 0, rows: [] }
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const probe = this.dataset.length
    if (probe !== undefined) {
      if (probe.includes('3.8rem')) return rect(0, 60 + scene.statusBar)
      if (probe.includes('--exp-bottom-bar')) return rect(0, 64 + scene.home)
      if (probe === 'env(safe-area-inset-top, 0px)') return rect(0, scene.statusBar)
      return rect(0, 104)
    }
    const rows = [...document.querySelectorAll<HTMLElement>('div > p, div > ul > li')]
    const index = rows.indexOf(this)
    if (index >= 0 && scene.rows[index] !== undefined) return rect(scene.rows[index], 20)
    if (this.tagName === 'DIV' && scene.rows.length > 0) return rect(scene.rows[0]!, scene.rows.length * 20)
    return rect(0, 0)
  })
  frames = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Rows starting at `top`, one under another. */
const rowsFrom = (
  top: number,
  count: number,
) => Array.from({ length: count }, (_, i) => top + i * 20)

function moved(rows: number[]) {
  scene.rows = rows
  act(() => {
    window.dispatchEvent(new Event('scroll'))
    nextFrame()
  })
}

describe('the rows the card stands in for', () => {
  it('are the year heading and each line, not the breakdown under them', () => {
    const wrap = makeList(3)
    expect(listRows(wrap).map((row) => row.textContent)).toEqual(['2040', 'Plan 1,2M €', 'Plan 1,2M €', 'Plan 1,2M €'])
  })

  it('are inside only where every one is, by the margin asked for', () => {
    const wrap = makeList(2)
    scene.rows = [100, 120, 140]
    const band = { top: 60, bottom: 748 }
    expect(rowsInside(listRows(wrap), band, 0)).toBe(true)
    scene.rows = [100, 120, 729]
    expect(rowsInside(listRows(wrap), band, 0)).toBe(false)
    expect(rowsInside(listRows(wrap), band, -0.5)).toBe(false)
    scene.rows = [100, 120, 728]
    expect(rowsInside(listRows(wrap), band, 0)).toBe(true)
    expect(rowsInside(listRows(wrap), band, READABLE_MARGIN)).toBe(false)
    expect(rowsInside([], band, 0)).toBe(false)
  })
})

describe('what is pinned under the header', () => {
  it('is found by what is drawn there, down a stack, and the card never counts', () => {
    const nav = document.createElement('nav')
    nav.style.position = 'sticky'
    const card = document.createElement('div')
    card.setAttribute('role', 'tooltip')
    card.style.position = 'absolute'
    document.body.append(nav, card)
    nav.getBoundingClientRect = () => rect(60, 44)
    card.getBoundingClientRect = () => rect(0, 400)
    const at = vi.fn((_x: number, y: number) => (y < 104 ? [card, nav, document.body] : [card, document.body]))
    Object.defineProperty(document, 'elementsFromPoint', { value: at, configurable: true })
    expect(pinnedBottom(150, 60)).toBe(104)
    // Nothing pinned there: the band's own top.
    at.mockReturnValue([card, document.body])
    expect(pinnedBottom(150, 60)).toBe(60)
    Reflect.deleteProperty(document, 'elementsFromPoint')
    expect(pinnedBottom(150, 60)).toBe(60)
  })
})

describe('useListReadable', () => {
  function mount(lines: number) {
    const wrap = makeList(lines)
    const ref = { current: wrap }
    return renderHook(({ pressing, year }) => useListReadable(ref, pressing, year), {
      initialProps: { pressing: false, year: 0 },
    })
  }

  it('is false while nothing is pressed, and decided as the press begins', () => {
    scene.rows = rowsFrom(300, 8)
    const hook = mount(7)
    expect(hook.result.current === 'whole').toBe(false)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(true)
    hook.rerender({ pressing: false, year: 0 })
    expect(hook.result.current === 'whole').toBe(false)
  })

  it('reads a list cut at the bottom, or under the header, as one that cannot be read', () => {
    // 812 - 64 = 748 is the tab bar's top; the last row ends at 760.
    scene.rows = rowsFrom(600, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(false)
    hook.rerender({ pressing: false, year: 0 })
    scene.rows = rowsFrom(50, 8)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(false)
  })

  it(`does not blink at an edge: whole stays whole until cut, cut stays cut until ${READABLE_MARGIN}px inside`, () => {
    // Last row ending at 748, the tab bar's top: whole.
    scene.rows = rowsFrom(588, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(true)
    // A pixel over: cut, and the card comes.
    moved(rowsFrom(589, 8))
    expect(hook.result.current === 'whole').toBe(false)
    // Back a pixel inside, and then to the edge again: still cut.
    moved(rowsFrom(587, 8))
    expect(hook.result.current === 'whole').toBe(false)
    moved(rowsFrom(588, 8))
    expect(hook.result.current === 'whole').toBe(false)
    // Clear of the edge by the margin: whole again.
    moved(rowsFrom(588 - READABLE_MARGIN, 8))
    expect(hook.result.current === 'whole').toBe(true)
  })

  it('counts a status bar of 0, 47 or 59px with the header, and a raised tab bar with the home indicator', () => {
    for (const statusBar of [0, 47, 59]) {
      scene = { statusBar, home: 0, rows: rowsFrom(60 + statusBar, 8) }
      const hook = mount(7)
      hook.rerender({ pressing: true, year: 0 })
      expect(hook.result.current === 'whole', `status bar ${statusBar}`).toBe(true)
      hook.unmount()
      scene.rows = rowsFrom(60 + statusBar - 1, 8)
      const under = mount(7)
      under.rerender({ pressing: true, year: 0 })
      expect(under.result.current === 'whole', `status bar ${statusBar}, a pixel under the header`).toBe(false)
      under.unmount()
    }
    // A home indicator of 34px raises the tab bar's top to 714: a list ending at 730 is cut.
    scene = { statusBar: 47, home: 34, rows: rowsFrom(570, 8) }
    const raised = mount(7)
    raised.rerender({ pressing: true, year: 0 })
    expect(raised.result.current === 'whole').toBe(false)
  })

  it('measures the bars again after a rotation or a change of text size', () => {
    scene.rows = rowsFrom(300, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(true)
    // The header grows with the text: the heading, at 300, is now under it.
    scene.statusBar = 260
    act(() => {
      window.dispatchEvent(new Event('resize'))
      nextFrame()
    })
    expect(hook.result.current === 'whole').toBe(false)
  })

  it('decides again when the list grows, as a line ends and its row takes a second line', () => {
    let grew: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          grew = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    scene.rows = rowsFrom(580, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current === 'whole').toBe(true)
    scene.rows = [...rowsFrom(580, 7), 720 + 20]
    // Decided in the observer's own report, which comes before paint: no frame later.
    act(() => grew())
    expect(hook.result.current === 'whole').toBe(false)
  })

  it('watches the page as well as the list, so content above it that moves it counts', () => {
    const watched: Element[] = []
    let report: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          report = cb
        }
        observe(el: Element) {
          watched.push(el)
        }
        disconnect() {}
      },
    )
    scene.rows = rowsFrom(580, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(watched).toContain(document.documentElement)
    // A breakdown opening above pushes the list down by 40px, its own size the same.
    scene.rows = rowsFrom(620, 8)
    act(() => report())
    expect(hook.result.current === 'whole').toBe(false)
  })

  it('takes the tab bar as its own box, border and all, where it is drawn over the screen', () => {
    // The probe says 64px; the bar's box, with its 1px border, starts at 747.
    const bar = document.createElement('nav')
    bar.style.position = 'fixed'
    bar.getBoundingClientRect = () => rect(747, 65)
    document.body.append(bar)
    Object.defineProperty(document, 'elementsFromPoint', {
      value: (
        _x: number,
        y: number,
      ) => (y >= 747 ? [bar, document.body] : [document.body]),
      configurable: true,
    })
    expect(pinnedTop(150, 748)).toBe(747)
    scene.rows = rowsFrom(588, 8)
    const wrap = makeList(7)
    document.body.append(bar)
    const hook = renderHook(() => useListReadable({ current: wrap }, true, 0))
    expect(hook.result.current === 'whole').toBe(false)
    Reflect.deleteProperty(document, 'elementsFromPoint')
  })

  it('tells a list partly in sight from one out of sight, with a status bar of 0, 47 or 59px', () => {
    for (const statusBar of [0, 47, 59]) {
      // The first line row whole above the tab bar's top (748), the rest under it: partly in sight.
      scene = { statusBar, home: 0, rows: rowsFrom(700, 8) }
      const part = mount(7)
      part.rerender({ pressing: true, year: 0 })
      expect(part.result.current, `status bar ${statusBar}`).toBe('part')
      part.unmount()
      // All of it under the tab bar: out of sight.
      scene.rows = rowsFrom(760, 8)
      const none = mount(7)
      none.rerender({ pressing: true, year: 0 })
      expect(none.result.current, `status bar ${statusBar}`).toBe('none')
      none.unmount()
    }
  })

  it('does not count the year heading alone, or a sliver of a row, as a list in sight', () => {
    // The heading whole at 728, the first line row starting at the tab bar's top: nothing of the lines to read.
    scene.rows = rowsFrom(728, 8)
    const heading = mount(7)
    heading.rerender({ pressing: true, year: 0 })
    expect(heading.result.current).toBe('none')
    heading.unmount()
    // A row cut by 1px.
    scene.rows = rowsFrom(709, 8)
    const sliver = mount(7)
    sliver.rerender({ pressing: true, year: 0 })
    expect(sliver.result.current).toBe('none')
  })

  it(`counts a list in sight once a line can be read, and gone only once that line is ${READABLE_MARGIN}px away`, () => {
    scene.rows = rowsFrom(760, 8)
    const hook = mount(7)
    hook.rerender({ pressing: true, year: 0 })
    expect(hook.result.current).toBe('none')
    // Only the heading shows: not yet.
    moved(rowsFrom(728, 8))
    expect(hook.result.current).toBe('none')
    // The first line row whole: in sight.
    moved(rowsFrom(708, 8))
    expect(hook.result.current).toBe('part')
    // That line cut by 12px: still counted, within the margin.
    moved(rowsFrom(720, 8))
    expect(hook.result.current).toBe('part')
    // The margin out of the band: gone.
    moved(rowsFrom(728 + READABLE_MARGIN, 8))
    expect(hook.result.current).toBe('none')
  })

  it('cannot read a list with nothing to measure', () => {
    const ref = { current: null }
    const hook = renderHook(() => useListReadable(ref, true, 0))
    expect(hook.result.current === 'whole').toBe(false)
  })
})

/**
 * Outside React's test helper, which runs every effect before it returns, what is ready when a render has committed
 * is what the browser paints: a decision left to a normal effect, or to a later frame, is not there yet.
 */
describe('a decision drawn in the frame it is made for', () => {
  function Probe({
    list,
    pressing,
    year,
    seen,
  }: {
    list: { current: HTMLElement }
    pressing: boolean
    year: number
    seen: boolean[]
  }) {
    seen.push(useListReadable(list, pressing, year) === 'whole')
    return null
  }

  function frame(
    root: ReturnType<typeof createRoot>,
    props: Parameters<typeof Probe>[0],
  ) {
    flushSync(() => root.render(<Probe {...props} />))
    return props.seen.at(-1)
  }

  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }
  let before: boolean | undefined
  beforeEach(() => {
    before = environment.IS_REACT_ACT_ENVIRONMENT
    environment.IS_REACT_ACT_ENVIRONMENT = false
  })
  afterEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = before
  })

  it('is decided as the press begins, before paint, with no effect or frame after', () => {
    scene.rows = rowsFrom(300, 8)
    const list = { current: makeList(7) }
    const root = createRoot(document.createElement('div'))
    const seen: boolean[] = []
    expect(frame(root, { list, pressing: false, year: 0, seen })).toBe(false)
    expect(frame(root, { list, pressing: true, year: 0, seen })).toBe(true)
    root.unmount()
  })

  it('is decided again, before paint, when the year pressed grows the list over the edge', () => {
    scene.rows = rowsFrom(580, 8)
    const list = { current: makeList(7) }
    const root = createRoot(document.createElement('div'))
    const seen: boolean[] = []
    expect(frame(root, { list, pressing: true, year: 3, seen })).toBe(true)
    // The next year's figures say when a line ended: the last row takes a second line and ends 12px under the bar.
    scene.rows = [...rowsFrom(580, 7), 740]
    expect(frame(root, { list, pressing: true, year: 4, seen })).toBe(false)
    expect(frames).toHaveLength(0)
    root.unmount()
  })
})
