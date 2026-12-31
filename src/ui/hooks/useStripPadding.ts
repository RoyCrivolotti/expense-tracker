import { useLayoutEffect, type RefObject } from 'react'

/** The side padding of each option in a sideways strip, in rem: what it has with room to spare, and how far it goes. */
const USUAL = 0.75
const TIGHTEST = 0.4
const WIDEST = 1.6
const STEP = 0.025
const STEPS = Array.from({ length: Math.round((WIDEST - TIGHTEST) / STEP) + 1 }, (_, i) => TIGHTEST + i * STEP)
/** Between these shares of its words showing, the option at the edge is plainly cut: there is more, and it scrolls. */
const LEAST_SHOWN = 1 / 3
const MOST_SHOWN = 2 / 3

interface Strip {
  /** Each option's words, in px, with no padding. */
  labels: number[]
  /** What a side of the strip keeps clear of its options, the gap between two, and an option's two borders, in px. */
  inset: number
  gap: number
  borders: number
  /** The strip's own width in px, and how much of its end something is drawn over while there is more to scroll to. */
  room: number
  veil: number
  /** What an option is never narrower than, in px. */
  leastWidth: number
  /** One rem in px. */
  rem: number
}

const widthOf = (
  strip: Strip,
  label: number,
  padding: number,
) => Math.max(strip.leastWidth, label + 2 * padding * strip.rem + strip.borders)

function fits(
  strip: Strip,
  padding: number,
): boolean {
  const options = strip.labels.reduce((sum, label) => sum + widthOf(strip, label, padding), 0)
  // A pixel to spare, since a browser may round each width up.
  return options + strip.gap * (strip.labels.length - 1) + 2 * strip.inset + 1 <= strip.room
}

/**
 * How much of its words the option at the strip's edge shows, from 0 to 1. The words and not the button: with only an
 * option's padding past the edge, or only its padding inside it, nothing looks cut.
 */
function shownAtEdge(
  strip: Strip,
  padding: number,
): number {
  const edge = strip.room - strip.veil
  let left = strip.inset
  for (const label of strip.labels) {
    const width = widthOf(strip, label, padding)
    if (left + width > edge) return Math.min(1, Math.max(0, (edge - left - (width - label) / 2) / label))
    left += width + strip.gap
  }
  return 1
}

/**
 * The side padding, in rem, that lets every option of a strip show, or, where none does, one that leaves the option at
 * the edge plainly cut. A strip a few pixels too wide scrolls by almost nothing, and one whose edge falls between two
 * options does not look as if it scrolls at all.
 */
export function stripPadding(strip: Strip): number {
  const nearest = (
    cost: (padding: number) => number,
    from: number[],
  ) => from.reduce((best, padding) => (cost(padding) < cost(best) ? padding : best))
  const fitting = STEPS.filter((padding) => padding <= USUAL + STEP / 2 && fits(strip, padding))
  if (fitting.length > 0) return fitting.at(-1)!
  const cut = STEPS.filter((padding) => {
    const shown = shownAtEdge(strip, padding)
    return shown >= LEAST_SHOWN && shown <= MOST_SHOWN
  })
  return cut.length > 0
    ? nearest((padding) => Math.abs(padding - USUAL), cut)
    : nearest((padding) => Math.abs(shownAtEdge(strip, padding) - 0.5), STEPS)
}

const px = (value: string) => Number.parseFloat(value) || 0

function measure(
  strip: HTMLElement,
  veil: number,
): Strip | null {
  const options = [...strip.children]
  if (strip.clientWidth === 0 || !options[0]) return null
  const own = getComputedStyle(strip)
  const option = getComputedStyle(options[0])
  const rem = px(getComputedStyle(document.documentElement).fontSize)
  return {
    labels: options.map((child) => {
      const words = document.createRange()
      words.selectNodeContents(child)
      return words.getBoundingClientRect().width
    }),
    inset: px(own.paddingLeft),
    gap: px(own.columnGap),
    borders: px(option.borderLeftWidth) + px(option.borderRightWidth),
    room: strip.clientWidth,
    veil: veil * rem,
    leastWidth: px(option.minWidth),
    rem,
  }
}

/**
 * Sets `--strip-padding` on a strip of options that scrolls sideways, from the width its words and the strip really
 * have. `labels` is the options' words, in one string, so new ones are measured. `veil` is how much of the strip's end, in
 * rem, a fade or an arrow covers while there is more to scroll to.
 */
export function useStripPadding(
  ref: RefObject<HTMLElement | null>,
  labels: string,
  veil = 0,
): void {
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    const fit = () => {
      const measured = measure(strip, veil)
      if (measured) strip.style.setProperty('--strip-padding', `${stripPadding(measured).toFixed(3)}rem`)
    }
    fit()
    // Its height changes with the text size, and never with the padding set here, so this cannot run in a circle.
    const watcher = new ResizeObserver(fit)
    watcher.observe(strip)
    let gone = false
    // The app's own font can arrive after the first drawing, with the strip no taller for it.
    void document.fonts?.ready.then(() => {
      if (!gone) fit()
    })
    return () => {
      gone = true
      watcher.disconnect()
    }
  }, [ref, labels, veil])
}
