import { useLayoutEffect, type RefObject } from 'react'

/** The side padding of each option in a sideways strip, in rem: what it has with room to spare, and how far it goes. */
const USUAL = 0.75
const TIGHTEST = 0.4
const WIDEST = 1.6
/** How far it goes instead to end on another word than one too short to look cut. */
const WIDEST_PAST_SHORT = 1.85
const STEP = 0.025
const stepsTo = (widest: number) =>
  Array.from({ length: Math.round((widest - TIGHTEST) / STEP) + 1 }, (_, i) => TIGHTEST + i * STEP)
const STEPS = stepsTo(WIDEST)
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
  /** The narrowest words, in rem, that look cut with half of them showing; 0 where any do. */
  leastCut: number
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
 * The option at the strip's edge: how wide its words are, and how much of them shows, from 0 to 1. The words and not the
 * button: with only an option's padding past the edge, or only its padding inside it, nothing looks cut.
 */
function atEdge(
  strip: Strip,
  padding: number,
): { label: number; shown: number } {
  const edge = strip.room - strip.veil
  let left = strip.inset
  for (const label of strip.labels) {
    const width = widthOf(strip, label, padding)
    if (left + width > edge)
      return { label, shown: Math.min(1, Math.max(0, (edge - left - (width - label) / 2) / label)) }
    left += width + strip.gap
  }
  return { label: Infinity, shown: 1 }
}

/** Of `from`, the padding nearest the usual one that leaves the option at the edge plainly cut, or the nearest to it. */
function plainestCut(
  strip: Strip,
  from: number[],
): number {
  const nearest = (
    cost: (padding: number) => number,
    among: number[],
  ) => among.reduce((best, padding) => (cost(padding) < cost(best) ? padding : best))
  const cut = from.filter((padding) => {
    const { shown } = atEdge(strip, padding)
    return shown >= LEAST_SHOWN && shown <= MOST_SHOWN
  })
  return cut.length > 0
    ? nearest((padding) => Math.abs(padding - USUAL), cut)
    : nearest((padding) => Math.abs(atEdge(strip, padding).shown - 0.5), from)
}

/**
 * The side padding, in rem, that lets every option of a strip show, or, where none does, one that leaves the option at
 * the edge plainly cut. A strip a few pixels too wide scrolls by almost nothing, and one whose edge falls between two
 * options does not look as if it scrolls at all. Nor does one that ends on half of a word as short as "FI"
 * (`leastCut`): there, and only there, the edge is brought to a longer word.
 */
export function stripPadding(strip: Strip): number {
  const fitting = STEPS.filter((padding) => padding <= USUAL + STEP / 2 && fits(strip, padding))
  if (fitting.length > 0) return fitting.at(-1)!
  const longEnough = (padding: number) => atEdge(strip, padding).label >= strip.leastCut * strip.rem
  const padding = plainestCut(strip, STEPS)
  const others = longEnough(padding) ? [] : stepsTo(WIDEST_PAST_SHORT).filter(longEnough)
  return others.length > 0 ? plainestCut(strip, others) : padding
}

const px = (value: string) => Number.parseFloat(value) || 0

function measure(
  strip: HTMLElement,
  veil: number,
  leastCut: number,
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
    leastCut,
  }
}

/**
 * Sets `--strip-padding` on a strip of options that scrolls sideways, from the width its words and the strip really
 * have. `labels` is the options' words, in one string, so new ones are measured. `veil` is how much of the strip's end, in
 * rem, a fade or an arrow covers while there is more to scroll to, and `leastCut` the narrowest words, in rem, that may
 * be the ones cut at the edge.
 */
export function useStripPadding(
  ref: RefObject<HTMLElement | null>,
  labels: string,
  veil = 0,
  leastCut = 0,
): void {
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    const fit = () => {
      const measured = measure(strip, veil, leastCut)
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
  }, [ref, labels, veil, leastCut])
}
