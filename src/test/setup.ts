import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { setMotionDisabledForTests } from '../ui/hooks/motion'

// How long findBy* and waitFor keep looking before they fail with the screen printed. The 1 s
// default ran out on a slow CI runner for elements that were on their way; 5 s still fails well
// inside the 15 s test limit, so a missing element reports as itself, not as a timeout.
configure({ asyncUtilTimeout: 5_000 })

// An overlay that animates out stays mounted for the animation, which would turn every
// "it closed" assertion into a wait. Tests that are about motion switch it back on.
setMotionDisabledForTests(true)

// jsdom implements neither, and anything that previews a File (the receipts
// strip) or downloads a Blob (the CSV exports) reaches for them. Stubbing once
// here beats the per-file `vi.stubGlobal('URL', ...)` each such test used to
// carry — and those stubs replaced the whole URL object, taking `createObjectURL`'s
// siblings with them.
if (!URL.createObjectURL) {
  URL.createObjectURL = vi.fn(() => 'blob:mock')
}
if (!URL.revokeObjectURL) {
  URL.revokeObjectURL = vi.fn()
}

/**
 * jsdom defines window.scrollTo and then throws "Not implemented" out of it. The Modal
 * and the report overlay both call it on open, so a clean run printed 150 lines of that,
 * which reads as a broken test suite to anyone running `npm run verify` for the first
 * time. Assigned rather than guarded on absence, unlike the two above: jsdom does provide
 * the method, it just refuses to do anything with it. A spy rather than a bare no-op, so
 * a test can still assert a scroll was asked for.
 */
if (typeof window !== 'undefined') {
  window.scrollTo = vi.fn()
}

/** jsdom measures an element, always as 0 by 0, but has nothing at all for a range of text (`useStripPadding`). */
if (typeof Range !== 'undefined' && !('getBoundingClientRect' in Range.prototype)) {
  Object.assign(Range.prototype, { getBoundingClientRect: () => new DOMRect() })
}

/**
 * jsdom has no ResizeObserver, and anything that repositions itself when its
 * content changes (popovers) constructs one. The stub records every instance so
 * a test can drive a resize — `resizeObservers.at(-1)?.trigger()` — rather than
 * only proving the hook does not crash.
 */
export const resizeObservers: { target: Element | null; trigger: () => void }[] = []

if (!('ResizeObserver' in globalThis)) {
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    private readonly entry: { target: Element | null; trigger: () => void }
    constructor(callback: () => void) {
      this.entry = { target: null, trigger: callback }
      resizeObservers.push(this.entry)
    }
    observe(target: Element) {
      this.entry.target = target
    }
    unobserve() {}
    disconnect() {
      const i = resizeObservers.indexOf(this.entry)
      if (i !== -1) resizeObservers.splice(i, 1)
    }
  }
}

afterEach(() => {
  cleanup()
  resizeObservers.length = 0
  // The scrollTo spy above is one function for the whole file, and spying on it again hands
  // back the same one with the last test's calls still on it: a test that expects no scroll
  // would pass or fail depending on which test ran before it.
  if (typeof window !== 'undefined' && vi.isMockFunction(window.scrollTo)) window.scrollTo.mockReset()
})
