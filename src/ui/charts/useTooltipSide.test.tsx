import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeBars } from '#src/testing/fakeBars.ts'
import { roomAround, visibleBand } from './screenBand'
import styles from './charts.module.css'
import { capHeight, chooseSide, pickSide, sideGoingPast, sideKeepingAbove } from './tooltipSides'
import { useTooltipSide } from './useTooltipSide'

const BAR = 60
const PANEL = 200
/** How wide a chart kept in its card is, and a panel at full width with it. */
const WIDTH = 340
/** A panel already drawn beside a reading, at the right. */
const AT_RIGHT = `${styles.tooltipNarrow} ${styles.tooltipAtRight}`
const NO_POINTS = { x: 0, heights: [] }
const withBars = installFakeBars

/** A chart that can be moved, and a panel of a fixed content height, as refs. */
function scene(
  top: number,
  bottom: number,
  panelHeight = PANEL,
) {
  const chart = document.createElement('div')
  const panel = document.createElement('div')
  Object.defineProperty(panel, 'scrollHeight', { value: panelHeight, configurable: true })
  const move = (
    t: number,
    b: number,
  ) => {
    chart.getBoundingClientRect = () => ({ top: t, bottom: b, height: b - t }) as DOMRect
  }
  move(top, bottom)
  return { chart: { current: chart }, panel: { current: panel }, move }
}

const screenHeight = () => window.innerHeight

// The hook works out the side once a frame; a frame here is a tick of the fake clock.
const frame = () =>
  act(() => {
    vi.advanceTimersByTime(20)
  })
const event = (type: string) => {
  act(() => {
    window.dispatchEvent(new Event(type))
  })
  frame()
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('visibleBand and roomAround', () => {
  it('leave out what the header and the tab bar cover', () => {
    withBars()
    expect(visibleBand()).toEqual({ top: BAR, bottom: window.innerHeight - BAR })
    expect(roomAround({ top: 600, bottom: 700 })).toEqual({ above: 600 - BAR, below: window.innerHeight - BAR - 700 })
  })

  it('follow the visual viewport when there is one', () => {
    withBars()
    vi.stubGlobal('visualViewport', { offsetTop: 40, height: 500 })
    expect(visibleBand()).toEqual({ top: 40 + BAR, bottom: 40 + 500 - BAR })
  })
})

describe('visibleBand over the header', () => {
  it('starts at the status bar, not under the header, for a panel drawn over the header', () => {
    const bars = { header: 60, tabBar: 64, minPanel: 104, gap: 6, safeTop: 47 }
    expect(visibleBand(bars).top).toBe(60)
    expect(visibleBand(bars, true).top).toBe(47)
    expect(visibleBand(bars, true).bottom).toBe(visibleBand(bars).bottom)
  })
})

describe('pickSide', () => {
  it('takes the side with more room, and above when they are equal', () => {
    expect(pickSide({ above: 300, below: 200 })).toBe('above')
    expect(pickSide({ above: 100, below: 500 })).toBe('below')
    expect(pickSide({ above: 250, below: 250 })).toBe('above')
  })
})

describe('chooseSide', () => {
  it('picks the side with more room when there is none yet and both fit', () => {
    expect(chooseSide(null, { above: 300, below: 500 }, 200)).toBe('below')
    expect(chooseSide(null, { above: 500, below: 300 }, 200)).toBe('above')
    expect(chooseSide(null, { above: 250, below: 250 }, 200)).toBe('above')
  })

  it('picks the side that fits when only one does', () => {
    expect(chooseSide(null, { above: 100, below: 500 }, 200)).toBe('below')
    expect(chooseSide(null, { above: 500, below: 100 }, 200)).toBe('above')
  })

  it('cuts off the tail rather than the title when neither side has room', () => {
    // A little less room below than above, but the panel is cut at its end there, not its title.
    expect(chooseSide(null, { above: 240, below: 236 }, 300)).toBe('below')
    // Above only if it loses clearly less.
    expect(chooseSide(null, { above: 290, below: 100 }, 300)).toBe('above')
  })

  it('keeps a side while the panel still fits there, even if the other has more room', () => {
    expect(chooseSide('above', { above: 220, below: 600 }, 200)).toBe('above')
    expect(chooseSide('below', { above: 600, below: 200 }, 200)).toBe('below')
  })

  it('moves to the other side once the panel no longer fits, if that is clearly better', () => {
    expect(chooseSide('above', { above: 150, below: 400 }, 200)).toBe('below')
    expect(chooseSide('below', { above: 400, below: 150 }, 200)).toBe('above')
  })

  it('stays put when the other side is not clearly better, so it does not swap back and forth', () => {
    // On the tab bar side, nothing fits: 100px cut. Above would cut 50, which counts double.
    expect(chooseSide('below', { above: 150, below: 100 }, 200)).toBe('below')
    // Clearly less cut off above, and it moves.
    expect(chooseSide('below', { above: 170, below: 100 }, 200)).toBe('above')
    // Cut equally, the top counting double: from above it moves down, from below it stays.
    expect(chooseSide('above', { above: 140, below: 140 }, 200)).toBe('below')
    expect(chooseSide('below', { above: 140, below: 140 }, 200)).toBe('below')
  })
})

describe('capHeight', () => {
  it('draws the panel at its natural height while it already fits', () => {
    expect(capHeight(300, 200, 100)).toBeNull()
    // Right at the edge: still fits.
    expect(capHeight(206, 200, 100)).toBeNull()
  })

  it('caps to the room left once the gap is set aside, when that is more than the floor', () => {
    expect(capHeight(300, 500, 100)).toBe(294)
  })

  it('never shrinks the panel past the floor, even where that still clips a little', () => {
    expect(capHeight(50, 500, 100)).toBe(100)
  })

  it('never caps to more than the content actually needs', () => {
    // The floor is roomier than the content itself would ever require.
    expect(capHeight(50, 80, 100)).toBe(80)
  })
})

describe('the gap between panel and chart, as text grows', () => {
  it('comes off the room before the cap, so a larger gap leaves a shorter panel', () => {
    expect(capHeight(200, 300, 60)).toBe(194)
    expect(capHeight(200, 300, 60, 9)).toBe(191)
  })

  it('counts against the room above for a panel that keeps there', () => {
    expect(sideKeepingAbove({ above: 110, below: 600 }, 200, 104, 6)).toBe('above')
    expect(sideKeepingAbove({ above: 110, below: 600 }, 200, 104, 9)).toBe('below')
  })
})

describe('sideKeepingAbove, once below', () => {
  it('goes back above only with 8px more room than it took to go below', () => {
    expect(sideKeepingAbove({ above: 100, below: 600 }, 200, 104, 6, 'above')).toBe('below')
    expect(sideKeepingAbove({ above: 112, below: 600 }, 200, 104, 6, 'above')).toBe('above')
    expect(sideKeepingAbove({ above: 112, below: 600 }, 200, 104, 6, 'below')).toBe('below')
    expect(sideKeepingAbove({ above: 118, below: 600 }, 200, 104, 6, 'below')).toBe('above')
  })
})

describe('sideKeepingAbove', () => {
  it('keeps above while it fits there, and while it would only need to scroll', () => {
    expect(sideKeepingAbove({ above: 400, below: 600 }, 200, 104)).toBe('above')
    expect(sideKeepingAbove({ above: 120, below: 600 }, 200, 104)).toBe('above')
  })

  it('keeps above a short panel that fits, even under the floor', () => {
    expect(sideKeepingAbove({ above: 70, below: 600 }, 60, 104)).toBe('above')
  })

  it('goes below only where not even the floor fits above and below has more room', () => {
    expect(sideKeepingAbove({ above: 100, below: 600 }, 200, 104)).toBe('below')
    expect(sideKeepingAbove({ above: 100, below: 50 }, 200, 104)).toBe('above')
  })
})

describe('sideGoingPast', () => {
  it('keeps above while the panel is whole there', () => {
    expect(sideGoingPast({ above: 206, below: 600 }, 200, 104, 6)).toBe('above')
  })

  it('goes below rather than be cut above, if it is whole there', () => {
    expect(sideGoingPast({ above: 205, below: 206 }, 200, 104, 6)).toBe('below')
    // Cut either way, it keeps above as any other does.
    expect(sideGoingPast({ above: 205, below: 205 }, 200, 104, 6)).toBe('above')
    expect(sideGoingPast({ above: 100, below: 205 }, 200, 104, 6)).toBe('below')
  })

  it('changes side only for 8px more room than staying takes', () => {
    expect(sideGoingPast({ above: 205, below: 213 }, 200, 104, 6, 'above')).toBe('above')
    expect(sideGoingPast({ above: 205, below: 214 }, 200, 104, 6, 'above')).toBe('below')
    expect(sideGoingPast({ above: 213, below: 206 }, 200, 104, 6, 'below')).toBe('below')
    expect(sideGoingPast({ above: 214, below: 206 }, 200, 104, 6, 'below')).toBe('above')
  })
})

describe('useTooltipSide', () => {
  const render = (
    s: ReturnType<typeof scene>,
    content = 'Year 1',
  ) => renderHook(({ text }) => useTooltipSide(s.chart, s.panel, text), { initialProps: { text: content } })

  it('opens above a chart low on the screen and below one high on it', () => {
    withBars()
    expect(render(scene(screenHeight() - 300, screenHeight() - 70)).result.current.side).toBe('above')
    expect(render(scene(70, 300)).result.current.side).toBe('below')
  })

  it('goes past what is under the chart, and has only the room left there', () => {
    withBars()
    const s = scene(20, 250, 900)
    const row = scene(270, 314).chart
    const { result } = renderHook(() => useTooltipSide(s.chart, s.panel, 'x', true, row))
    const { result: alone } = renderHook(() => useTooltipSide(s.chart, s.panel, 'x', true))
    expect(result.current).toMatchObject({ side: 'below', past: 64 })
    expect(alone.current).toMatchObject({ side: 'below', past: 0 })
    expect(alone.current.maxHeight! - result.current.maxHeight!).toBe(64)
  })

  describe('kept inside the card its chart is in', () => {
    /** A chart with `over` above it and `under` below it in its own card, and a panel `need` tall about `points` of it. */
    function inCard(
      top: number,
      {
        over = 130,
        under = 47,
        need = 90,
        slim = 90,
        height = 200,
        points = [] as number[],
        padding = 0,
        x = 0,
        natural = WIDTH + 24,
        was = styles.tooltipDocked!,
      } = {},
    ) {
      const s = scene(top, top + height, need)
      s.chart.current.style.paddingTop = `${padding}px`
      Object.defineProperty(s.chart.current, 'clientWidth', { value: WIDTH })
      // The style sheet's part: no wider than its rows and 12 outside the chart, at the left unless it is put at the right.
      const layouts: Record<string, { left: number; width: number; tall: number }> = {
        [styles.tooltipNarrow!]: { left: -12, width: natural, tall: slim },
        [AT_RIGHT]: { left: WIDTH + 12 - natural, width: natural, tall: slim },
      }
      const layout = () =>
        layouts[s.panel.current.className.replace(styles.tooltipDocked!, '').trim()] ?? {
          left: 0,
          width: WIDTH,
          tall: need,
        }
      Object.defineProperty(s.panel.current, 'offsetLeft', { get: () => layout().left })
      Object.defineProperty(s.panel.current, 'offsetHeight', { get: () => layout().tall })
      Object.defineProperty(s.panel.current, 'offsetWidth', { get: () => layout().width })
      const card = document.createElement('section')
      s.panel.current.className = was
      card.append(s.chart.current)
      const at = { top }
      card.getBoundingClientRect = () => ({ top: at.top - over, bottom: at.top + height + under }) as DOMRect
      const move = (to: number) => {
        at.top = to
        s.move(to, to + height)
      }
      const { result, rerender } = renderHook(
        (about) => useTooltipSide(s.chart, s.panel, 'x', false, undefined, about),
        { initialProps: { x, heights: points } },
      )
      const readAt = (to: number) => rerender({ x: to, heights: points })
      const beside = () => result.current.beside
      /** Where the panel is drawn, as the style sheet has it. */
      const drawn = () => {
        const { side, past, overHeader } = result.current
        const gap = 6
        const tall = { left: slim, right: slim, full: need }[beside() ?? 'full']
        const start = side === 'above' ? at.top - gap - past - tall : at.top + height + gap + past
        return { top: start, bottom: start + tall, side, overHeader, cap: result.current.maxHeight }
      }
      return {
        drawn,
        move,
        readAt,
        beside,
        classes: () => s.panel.current.className,
        card: () => ({ top: at.top - over, bottom: at.top + height + under }),
      }
    }

    it('stands above the chart where its card has the room', () => {
      withBars()
      expect(inCard(300).drawn()).toEqual({ top: 204, bottom: 294, side: 'above', overHeader: false, cap: null })
    })

    it('never leaves the card, whatever the room, the text size or how far the page has gone', () => {
      withBars()
      for (const [over, under] of [
        [60, 47],
        [87, 70],
        [133, 47],
        [261, 101],
      ])
        for (const need of [90, 135, 218, 260]) {
          const one = inCard(500, { over, under, need, points: [79, 118] })
          for (let top = 500; top > -60; top -= 20) {
            one.move(top)
            event('scroll')
            const { top: from, bottom: to, cap } = one.drawn()
            const where = `${over}/${under}, ${need}px, at ${top}`
            expect(to, where).toBeLessThanOrEqual(one.card().bottom)
            expect(from, where).toBeGreaterThanOrEqual(one.card().top)
            expect(cap, where).toBeNull()
          }
        }
    })

    it('goes over the chart’s foot, not under it, where the header has taken the room above', () => {
      withBars()
      const { side, top, bottom } = inCard(70).drawn()
      expect(side).toBe('below')
      expect(bottom).toBe(70 + 200 + 47 - 6)
      expect(top).toBeLessThan(270)
    })

    /**
     * With the chart's top at 85, a panel above lies over its first 71px, or its first 11 from over the header, and one
     * below over all from 151 down. At 20 those are 136, 76 and 151.
     */
    it.each([
      { about: 'a point low in the chart', top: 85, points: [170], side: 'above', hidden: [] },
      { about: 'one high in it', top: 85, points: [40], side: 'below', hidden: [] },
      { about: 'one in the middle', top: 85, points: [110], side: 'below', hidden: [] },
      { about: 'one whose ring alone would be under it', top: 85, points: [145], side: 'above', hidden: [] },
      { about: 'points with room over the chart', top: 300, points: [20, 170], side: 'above', hidden: [] },
      { about: 'one high and one low', top: 85, points: [40, 170], side: 'above', overHeader: true, hidden: [] },
      { about: 'one just clear of it and one low', top: 85, points: [84, 170], side: 'above', hidden: [] },
      { about: 'the same with no room over the header', top: 20, points: [50, 170], side: 'below', hidden: [170] },
      { about: 'more low than high there', top: 20, points: [50, 170, 180], side: 'above', hidden: [50] },
      {
        about: 'one clear of it by the chart’s padding and one low',
        top: 85,
        points: [76, 170],
        padding: 6,
        side: 'above',
        hidden: [],
      },
    ])(
      'hides as few of its points as it can: $about',
      ({ top, points, padding = 0, side, overHeader = false, hidden }) => {
        withBars()
        const { drawn } = inCard(top, { points, padding })
        expect(drawn()).toMatchObject({ side, overHeader })
        expect(points.filter((y) => top + padding + y > drawn().top && top + padding + y < drawn().bottom)).toEqual(
          hidden,
        )
        expect(drawn().bottom).toBeLessThanOrEqual(top + 200 + 47)
      },
    )

    /** At 20 the panel hides the point at 170 from below and the one at 50 from above: 190 wide, it goes beside them. */
    it.each([
      { points: 'near the right end', x: 300, beside: 'left' },
      { points: 'near the left end', x: 60, beside: 'right' },
      { points: 'near the right end, from beside one near the left', x: 300, was: AT_RIGHT, beside: 'left' },
      { points: 'with just the room on the left', x: 186.25, beside: 'left' },
      { points: 'with a little less on the left', x: 186, beside: null },
      { points: 'with just the room on the right', x: 153.75, beside: 'right' },
      { points: 'with a little less on the right', x: 154, beside: null },
      { points: 'in the middle, under a narrower panel', x: 170, natural: 150, beside: 'right' },
      { points: 'near the end, under one as wide as the chart', x: 300, natural: 320, beside: null },
      { points: 'it hides none of at full width', x: 300, heights: [50], beside: null },
      { points: 'with room over the chart', x: 300, top: 300, beside: null, side: 'above' },
      {
        points: 'of a chart whose card shows less than the panel is tall',
        x: 300,
        top: 640,
        over: 30,
        need: 100,
        slim: 100,
        heights: [10, 50],
        beside: 'left',
      },
    ])(
      'is drawn beside points $points',
      ({
        x,
        natural = 190,
        heights = [50, 170],
        top = 20,
        over = 130,
        need = 90,
        slim = 90,
        was = styles.tooltipDocked!,
        beside,
        side = 'below',
      }) => {
        withBars()
        const one = inCard(top, { points: heights, x, natural, over, need, slim, was })
        expect({ beside: one.beside(), side: one.drawn().side }).toEqual({ beside, side })
        // Measured at its rows' own width at the left, and left as it was.
        expect(one.classes()).toBe(was)
      },
    )

    /** Its names wrap at full width: 90 tall there and 70 beside the points, where it would just clear the one at 155. */
    it.each([
      { drawn: 'full width', was: styles.tooltipDocked! },
      { drawn: 'beside them', was: AT_RIGHT },
    ])('is placed by its height where it goes, not by the one it is drawn at, from $drawn', ({ was }) => {
      withBars()
      const one = inCard(20, { points: [50, 155], x: 300, natural: 190, slim: 70, was })
      expect(one.beside()).toBe('left')
      expect(one.drawn().bottom).toBe(one.card().bottom - 6)
    })

    it.each([
      { reading: 'at the other end', to: 60, beside: 'right' },
      { reading: 'in the middle, with no room beside it', to: 170, beside: null },
    ])('moves with the reading, to one $reading', ({ to, beside }) => {
      withBars()
      const one = inCard(20, { points: [50, 170], x: 300, natural: 190 })
      expect(one.beside()).toBe('left')
      one.readAt(to)
      expect(one.beside()).toBe(beside)
    })

    it('is as wide as its chart again once the page has given it room', () => {
      withBars()
      const one = inCard(20, { points: [50, 170], x: 300, natural: 190 })
      expect(one.beside()).toBe('left')
      one.move(300)
      event('scroll')
      expect(one.beside()).toBeNull()
    })

    it.each([
      { page: 'up until the point is under it', tops: [143], side: 'below' },
      { page: 'back by less than the margin', tops: [143, 148], side: 'below' },
      { page: 'back by more', tops: [143, 155], side: 'above' },
    ])('changes side once as the page moves $page', ({ tops, side }) => {
      withBars()
      const one = inCard(300, { points: [20] })
      expect(one.drawn().side).toBe('above')
      tops.forEach((top) => {
        one.move(top)
        event('scroll')
      })
      expect(one.drawn().side).toBe(side)
    })

    it.each([
      { reach: 'under the header’s edge', to: 86, overHeader: false },
      { reach: 'past it', to: 60, overHeader: true },
    ])('is drawn over the header where a tall one below reaches up $reach', ({ to, overHeader }) => {
      withBars()
      const one = inCard(85, { need: 260 })
      one.move(to)
      event('scroll')
      expect(one.drawn()).toMatchObject({ side: 'below', overHeader })
    })

    it('has the screen’s room in a chart that is in no card', () => {
      withBars()
      const s = scene(300, 500, 90)
      Object.defineProperty(s.panel.current, 'offsetHeight', { value: 90 })
      const { result } = renderHook(() => useTooltipSide(s.chart, s.panel, 'x', false, undefined, NO_POINTS))
      expect(result.current.past).toBe(0)
    })
  })

  it('is above when it has no chart to measure', () => {
    withBars()
    expect(renderHook(() => useTooltipSide(undefined, scene(0, 0).panel, 'x')).result.current.side).toBe('above')
  })

  it('has no cap while the panel already fits on its side', () => {
    withBars()
    expect(render(scene(screenHeight() - 300, screenHeight() - 70)).result.current.maxHeight).toBeNull()
  })

  it('caps the panel to the room on its side once it no longer fits either side', () => {
    withBars()
    // A short gap between the chart and both bars, and a panel far taller than either.
    const s = scene(screenHeight() / 2 - 40, screenHeight() / 2 + 40, 900)
    const { result } = render(s)
    // The panel is capped, not drawn at its full, overflowing height.
    expect(result.current.maxHeight).not.toBeNull()
    expect(result.current.maxHeight as number).toBeLessThan(900)
  })

  it('works the side out again as the page scrolls under it, once the side it is on runs out', () => {
    withBars()
    const s = scene(screenHeight() - 300, screenHeight() - 70)
    const { result } = render(s)
    expect(result.current.side).toBe('above')
    // Still room for the panel above: it stays above however the page moves.
    s.move(screenHeight() - 500, screenHeight() - 270)
    event('scroll')
    expect(result.current.side).toBe('above')
    // The chart has gone up the screen, and the panel would sit under the header: below.
    s.move(150, 380)
    event('scroll')
    expect(result.current.side).toBe('below')
    // And back down: above again, once below has run out.
    s.move(screenHeight() - 200, screenHeight() - 30)
    event('scroll')
    expect(result.current.side).toBe('above')
  })

  it('also works the side out when what it shows changes, since that changes its height', () => {
    withBars()
    const s = scene(screenHeight() - 300, screenHeight() - 70)
    const { result, rerender } = render(s)
    expect(result.current.side).toBe('above')
    // The chart moved without a scroll event reaching it; the next thing it shows settles it.
    s.move(150, 380)
    rerender({ text: 'Year 2' })
    expect(result.current.side).toBe('below')
  })

  it('measures the bars once, and again only when the screen changes', () => {
    withBars()
    const s = scene(300, 500)
    const probes = vi.spyOn(document.body, 'appendChild')
    render(s)
    const opened = probes.mock.calls.length
    expect(opened).toBeGreaterThan(0)
    // Every scroll frame reads the chart, not the bars.
    for (let i = 0; i < 5; i++) event('scroll')
    expect(probes.mock.calls.length).toBe(opened)
    // A rotation or the browser's toolbar changes the bars: measured again.
    event('resize')
    expect(probes.mock.calls.length).toBeGreaterThan(opened)
  })

  it('stops listening when it goes away', () => {
    withBars()
    const s = scene(300, 500)
    const remove = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(s)
    unmount()
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function), true)
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function))
  })
})
