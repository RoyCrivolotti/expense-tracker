import { useEffect, type RefObject } from 'react'
import styles from './planDesktop.module.css'

/**
 * What the bar remembers of the last row that cut a name or a figure: the bar's width then and the largest cut, in px,
 * for the page's text size and the number of levers it was seen with.
 */
interface Memory {
  cutAt: number
  cut: number
  rootPx: number
  levers: number
}

const FORGOTTEN = { cutAt: -Infinity, cut: 0 }

/**
 * By how many px the most cut of the levers' names and figures is short, as the bar is laid out now, and how wide the
 * widest figure that was cut is whole.
 */
function cuts(bar: HTMLElement): { cut: number; figure: number } {
  let cut = 0
  let figure = 0
  for (const part of bar.querySelectorAll(
    `.${styles.lever} .${styles.leverLabel}, .${styles.lever} .${styles.leverValue}`,
  )) {
    const short = part.scrollWidth - part.clientWidth
    cut = Math.max(cut, short)
    if (short > 0 && part.classList.contains(styles.leverValue ?? '')) figure = Math.max(figure, part.scrollWidth)
  }
  return { cut, figure }
}

/** The narrowest a wrapped column may be (planDesktop.module.css): as wide as the widest figure the row cut, if any. */
function setLeast(
  element: HTMLElement,
  figure: number,
): void {
  if (figure > 0) element.style.setProperty('--lever-least', `${figure}px`)
  else element.style.removeProperty('--lever-least')
}
function setRoom(
  element: HTMLElement,
  room: 'row' | 'wrap',
): void {
  // Only when it changed: a write each time the bar was measured is a change to the page, which is the kind of thing
  // WebKit's scroll anchoring answers.
  if (element.getAttribute('data-room') !== room) element.setAttribute('data-room', room)
}

/**
 * Lays the levers out in one row and reads every name and figure in it: if any is cut, by any amount, they wrap. Once
 * a row has cut something the bar stays wrapped until it is wider than it was then by more than the largest cut seen,
 * so it does not try the row again at every small change. A new text size or another number of levers forgets that.
 */
function decide(
  element: HTMLElement,
  memory: Memory,
): void {
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const levers = element.querySelectorAll(`.${styles.lever}`).length
  if (rootPx !== memory.rootPx || levers !== memory.levers) Object.assign(memory, FORGOTTEN, { rootPx, levers })
  const width = element.clientWidth
  if (width <= memory.cutAt + memory.cut) return setRoom(element, 'wrap')
  setRoom(element, 'row')
  setLeast(element, 0)
  const { cut, figure } = cuts(element)
  if (cut <= 0) return
  Object.assign(memory, { cutAt: width, cut })
  setLeast(element, figure)
  setRoom(element, 'wrap')
}

/**
 * Marks the levers bar with whether its levers fit in one row, every name and figure whole: `data-room="row"` or
 * `"wrap"`. Measured, not counted: a media query counts rem at the browser's own text size, so with the page's text set
 * larger a wide window still laid them in a row and cut a million to "1.000", and a width tuned on one font cut
 * "Monthly investing" on another (a Linux machine's, by 3px). A container query would measure the width, but a size
 * container in the stuck bar made WebKit move the page when a figure took focus. So the bar decides again whenever it
 * or anything in it changes, and once the page's fonts have loaded.
 */
export function useLeverRoom(bar: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = bar.current
    if (!element) return
    const memory: Memory = { ...FORGOTTEN, rootPx: 0, levers: 0 }
    decide(element, memory)
    // Decided again in the next frame, not inside an observer's answer: the decision changes the bar's height, and a
    // change of size in the same frame is what WebKit reports as a ResizeObserver loop.
    let frame = 0
    let gone = false
    const later = () => {
      if (gone) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => decide(element, memory))
    }
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : null
    resized?.observe(element)
    // A figure typed longer or shorter, a name changed, a lever starred in or out: what the row cut before may fit now.
    const forget = () => {
      Object.assign(memory, FORGOTTEN)
      later()
    }
    // The bar's own style is what deciding writes (--lever-least), so a change of its attributes does not count.
    const changed = new MutationObserver((records) => {
      if (records.some((record) => record.target !== element || record.type !== 'attributes')) forget()
    })
    changed.observe(element, { subtree: true, childList: true, characterData: true, attributeFilter: ['style'] })
    // Fonts that load late can make every name wider: what an earlier font cut says nothing about them.
    void document.fonts?.ready.then(forget)
    return () => {
      gone = true
      resized?.disconnect()
      changed.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [bar])
}
