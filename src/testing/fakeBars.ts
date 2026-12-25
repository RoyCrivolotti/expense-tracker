import { vi } from 'vitest'

/** The gap a docked panel keeps from its chart at the usual text size, which its probe measures. */
const PANEL_GAP = 6

/**
 * jsdom lays nothing out, so `useTooltipSide`'s probes (each a `visibility:hidden` div,
 * measured for its own height) would all read zero. This gives the bars and the panel's floor a
 * fixed height instead, and the gap between panel and chart its usual 6px, so `visibleBand`'s
 * header/tab-bar math has something real to work with; every other element still measures as a
 * zero-sized rect until a test overrides it for its own scene.
 */
export function installFakeBars(barHeight = 60) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this.style.height === '0.375rem' ? PANEL_GAP : barHeight
    return (
      this.style.visibility === 'hidden' ? { top: 0, bottom: height, height } : { top: 0, bottom: 0, height: 0 }
    ) as DOMRect
  })
}
