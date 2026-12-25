import { vi } from 'vitest'

/** What some probes measure where nothing is laid out: the gap a docked panel keeps from its chart at the usual text
 *  size, and no status bar or notch, as in a browser. */
const PROBES: Record<string, number> = { '0.375rem': 6, 'env(safe-area-inset-top, 0px)': 0 }

/**
 * jsdom lays nothing out, so `useTooltipSide`'s probes (each a `visibility:hidden` div,
 * measured for its own height) would all read zero. This gives the bars and the panel's floor a
 * fixed height instead, the gap between panel and chart its usual 6px and the status bar none, so `visibleBand`'s
 * header/tab-bar math has something real to work with; every other element still measures as a
 * zero-sized rect until a test overrides it for its own scene.
 */
export function installFakeBars(barHeight = 60) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = PROBES[this.dataset.length ?? ''] ?? barHeight
    return (
      this.style.visibility === 'hidden' ? { top: 0, bottom: height, height } : { top: 0, bottom: 0, height: 0 }
    ) as DOMRect
  })
}
