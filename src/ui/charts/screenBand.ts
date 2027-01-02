// The app's own bars cover the ends of the screen: the header, and on a phone the tab bar. A
// chart sitting against one of them has no room on that side, however far the page goes.
const HEADER_HEIGHT = 'calc(3.8rem + env(safe-area-inset-top, 0px))'
const TAB_BAR_HEIGHT = 'calc(var(--exp-bottom-bar, 4rem) + env(safe-area-inset-bottom, 0px))'
/** The status bar and the notch above the page, which nothing of the app's may cover. */
const SAFE_TOP = 'env(safe-area-inset-top, 0px)'

/** The least a panel is ever shrunk to: enough for its title and a couple of rows. Below this, a
 *  sliver that scrolls is worse than a slightly bigger box that clips into a bar. */
const MIN_PANEL_HEIGHT = '6.5rem'

/**
 * The gap the panel keeps from the chart (`.tooltipAbove` / `.tooltipBelow`), which its height does not include: 6px at
 * the usual text size, and measured, since it grows with the text and a cap that took 6px off left a larger card 3px
 * under the header.
 */
const PANEL_GAP_CSS = '0.375rem'
export const PANEL_GAP = 6

/** A CSS length in pixels, by laying it out: env() read back from a custom property is unreliable. */
function lengthPx(css: string): number {
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;top:0;visibility:hidden;pointer-events:none;height:${css}`
  // What it measures, for a test that lays nothing out to answer for it.
  probe.dataset.length = css
  document.body.appendChild(probe)
  const px = probe.getBoundingClientRect().height
  probe.remove()
  return px
}

/** How much of the screen each bar covers, and the floor a panel is never shrunk past. Laid out to
 *  measure, so kept while nothing resizes. */
export interface Bars {
  header: number
  tabBar: number
  minPanel: number
  gap: number
  safeTop: number
}

export function measureBars(): Bars {
  return {
    header: lengthPx(HEADER_HEIGHT),
    tabBar: lengthPx(TAB_BAR_HEIGHT),
    minPanel: lengthPx(MIN_PANEL_HEIGHT),
    gap: lengthPx(PANEL_GAP_CSS),
    safeTop: lengthPx(SAFE_TOP),
  }
}

/**
 * The part of the screen the app's bars leave free, in client coordinates. `overHeader` counts the header's room too,
 * down from the status bar, for a panel drawn over the header (`.tooltipOverHeader`).
 */
export function visibleBand(
  bars: Bars = measureBars(),
  overHeader = false,
): { top: number; bottom: number } {
  // The visual viewport moves with the toolbar and a pinch, so it is read fresh every time.
  const vv = window.visualViewport
  const offsetTop = vv?.offsetTop ?? 0
  return {
    top: offsetTop + (overHeader ? bars.safeTop : bars.header),
    bottom: offsetTop + (vv?.height ?? window.innerHeight) - bars.tabBar,
  }
}

/** The room above and below a box, inside the free band. */
export function roomAround(
  box: { top: number; bottom: number },
  band = visibleBand(),
): { above: number; below: number } {
  return { above: box.top - band.top, below: band.bottom - box.bottom }
}

/** The part of `band` that the chart's own card takes up. */
export function bandOfCard(
  chart: HTMLElement,
  band: { top: number; bottom: number },
): { top: number; bottom: number } {
  const card = chart.closest('section')?.getBoundingClientRect()
  return card ? { top: Math.max(band.top, card.top), bottom: Math.min(band.bottom, card.bottom) } : band
}
