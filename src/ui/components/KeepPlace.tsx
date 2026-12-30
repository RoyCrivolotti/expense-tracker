import { Component } from 'react'

/**
 * Something the reader was looking at, and how to find it again: a redraw often builds a list anew, so the element
 * itself is gone, and the one that took its place is the one with the same tag and words, counted from the top.
 */
interface Place {
  element: Element
  top: number
  tag: string
  words: string
  /** Which of the elements with that tag and those words it was, in the order of the page. */
  nth: number
}

/**
 * How long after the change the place is held. What a screen gains comes in over a few redraws (a card that waits for
 * an effect, a list that is drawn again), all within a moment of the change.
 */
export const SETTLE_MS = 400

/**
 * And how many frames the browser must have drawn by then. On a slow device the time alone can pass before the change
 * has been laid out once, and what the browser does about it comes a frame or two after that: WebKit scrolls the page
 * to a text field that has the focus when the field changes size, as a search box does when a button appears beside
 * it, and the search box is at the top of the page.
 */
export const SETTLE_FRAMES = 10

/** A page that has not scrolled for this long is at rest: the next scroll is not the end of a flick. */
const AT_REST_MS = 150

/**
 * What tells that the reader is moving the page themselves, which ends the hold: it must never work against a hand. A
 * finger that was on the screen before the change has nothing to say but `touchmove`.
 */
const READER_MOVES = ['wheel', 'touchstart', 'touchmove', 'keydown', 'pointerdown'] as const

/** Longer than a row's words, shorter than a list's: a place is one thing on the page, not the part that holds it. */
const MOST_WORDS = 300
const PLACES_KEPT = 3

const alike = (
  tag: string,
  words: string,
): Element[] => [...document.getElementsByTagName(tag)].filter((element) => element.textContent === words)

/**
 * The innermost things under the middle of the screen that have words of their own. What holds them (the list, the
 * tab) is left out on purpose: it is still on the page after a redraw, and what is added above the reader is added
 * inside it, so it would say that nothing moved.
 */
function placesUnderTheReader(): Place[] {
  if (typeof document.elementsFromPoint !== 'function') return []
  const under = document.elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2)
  const places: Place[] = []
  for (const element of under) {
    const words = element.textContent ?? ''
    if (words === '' || words.length > MOST_WORDS) continue
    const tag = element.tagName
    places.push({
      element,
      top: element.getBoundingClientRect().top,
      tag,
      words,
      nth: alike(tag, words).indexOf(element),
    })
    if (places.length === PLACES_KEPT) break
  }
  return places
}

/** How far the first place that can be found again has moved, or 0 when none can. */
function movedBy(places: Place[]): number {
  for (const place of places) {
    const now = place.element.isConnected ? place.element : alike(place.tag, place.words)[place.nth]
    if (now) return now.getBoundingClientRect().top - place.top
  }
  return 0
}

/**
 * Calls `done` once `SETTLE_MS` have passed and the browser has drawn `SETTLE_FRAMES` frames, whichever is later.
 * Frames are only drawn while the page is not busy, so a slow device gets the time it needs.
 */
function whenSettled(done: () => void): { cancel: () => void } {
  let frames = typeof requestAnimationFrame === 'undefined' ? SETTLE_FRAMES : 0
  let timeUp = false
  let frame = 0
  const check = () => {
    if (timeUp && frames >= SETTLE_FRAMES) done()
  }
  const drawn = () => {
    frames += 1
    if (frames < SETTLE_FRAMES) frame = requestAnimationFrame(drawn)
    check()
  }
  if (frames < SETTLE_FRAMES) frame = requestAnimationFrame(drawn)
  const timer = setTimeout(() => {
    timeUp = true
    check()
  }, SETTLE_MS)
  return {
    cancel: () => {
      clearTimeout(timer)
      if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(frame)
    },
  }
}

/**
 * Keeps what the reader is looking at where it is on the screen when `watch` changes. A screen that can change things
 * shows more than one that cannot (cards above a list, buttons on its rows), so the moment the server's rows replace a
 * saved copy, or a connection goes, what is above the reader grows or shrinks and would push their place away. So it
 * does when the banner about a saved copy comes, some seconds after the copy itself. A
 * reader at the top of the page is left there: what is new shows where it belongs.
 *
 * A class, because only `getSnapshotBeforeUpdate` runs before the screen is redrawn, which is when the place has to be
 * noted. A browser's own scroll anchoring cannot be relied on for this: WebKit has shipped none for most of its life,
 * and Chromium gives it up for a redraw that also changes how an ancestor is laid out, which this one does. WebKit
 * also moves the page itself after such a change (`SETTLE_FRAMES`), which is why a scroll is watched for as well.
 */
export class KeepPlace extends Component<{ watch: unknown }, object, Place[] | null> {
  private release: (() => void) | null = null
  private scrolledAt = 0
  private readonly noteScroll = () => {
    this.scrolledAt = Date.now()
  }

  override componentDidMount(): void {
    window.addEventListener('scroll', this.noteScroll, { passive: true })
  }

  override getSnapshotBeforeUpdate(before: { watch: unknown }): Place[] | null {
    return before.watch === this.props.watch || window.scrollY <= 0 ? null : placesUnderTheReader()
  }

  override componentDidUpdate(
    _props: { watch: unknown },
    _state: object,
    places: Place[] | null,
  ): void {
    if (places && places.length > 0) this.hold(places)
  }

  override componentWillUnmount(): void {
    this.release?.()
    window.removeEventListener('scroll', this.noteScroll)
  }

  /**
   * Puts the place back where it was: now, after each redraw for a moment, as the page grows or shrinks, and after a
   * scroll the reader did not make. A page that was at rest can only be scrolled by them through one of `READER_MOVES`, which ends the hold, so
   * any other scroll is the browser's or the app's. A page still coasting from a flick is left to coast.
   */
  private hold(places: Place[]): void {
    this.release?.()
    const align = () => {
      const moved = movedBy(places)
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' })
    }
    const atRest = Date.now() - this.scrolledAt > AT_REST_MS
    const redraws = typeof MutationObserver === 'undefined' ? null : new MutationObserver(align)
    // A banner that folds in or out changes the page's height with no redraw. Told of it before each frame is painted.
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align)
    const settled = whenSettled(() => release())
    const release = () => {
      redraws?.disconnect()
      resizes?.disconnect()
      settled.cancel()
      window.removeEventListener('scroll', align)
      for (const move of READER_MOVES) window.removeEventListener(move, release)
      this.release = null
    }
    for (const move of READER_MOVES) window.addEventListener(move, release, { passive: true })
    if (atRest) {
      window.addEventListener('scroll', align, { passive: true })
      resizes?.observe(document.body)
    }
    redraws?.observe(document.body, { childList: true, subtree: true })
    this.release = release
    align()
  }

  override render() {
    return null
  }
}
