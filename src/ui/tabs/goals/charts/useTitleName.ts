import { useLayoutEffect, useState, type RefObject } from 'react'
import type { TitleWords } from './heroTitle'

/** The most lines a phone gives the title before a long name is cut. */
const MAX_LINES = 3
/**
 * The fewest letters a phone's cut keeps: more than two names may share before the title stops cutting them (see
 * nameCut), so a cut name never reads like another scenario's.
 */
const KEEP_AT_LEAST = 24

/** The first `length` letters of `name`, without a stray space, comma or bracket at the end, and an ellipsis. */
function cutTo(
  name: string,
  length: number,
): string {
  return `${name.slice(0, length).replace(/[\s,.;:(\u2013-]+$/u, '')}\u2026`
}

/**
 * Where `name` may be cut, longest first: at each space past the letters it keeps, or, with no space there, at each
 * letter; not inside brackets where it can be cut outside them.
 */
export function nameCuts(name: string): string[] {
  const spaces: number[] = []
  for (let i = name.indexOf(' ', KEEP_AT_LEAST); i !== -1; i = name.indexOf(' ', i + 1)) spaces.unshift(i)
  const lengths =
    spaces.length > 0 ? spaces : Array.from({ length: name.length - KEEP_AT_LEAST }, (_, i) => name.length - 1 - i)
  const cuts = [...new Set(lengths.map((length) => cutTo(name, length)))]
  // A cut inside brackets reads as a fragment ("investing (a…"), so those go where there are others.
  const whole = cuts.filter((cut) => cut.split('(').length === cut.split(')').length)
  return whole.length > 0 ? whole : cuts
}

/**
 * The longest cut of `name` for which `fits` holds, or the shortest it may be cut to where none does (very large
 * text). The whole name where it fits as it is.
 */
export function fitName(
  name: string,
  fits: (candidate: string) => boolean,
): string {
  if (fits(name)) return name
  const cuts = nameCuts(name)
  return cuts.find(fits) ?? cuts.at(-1) ?? name
}

function linesOf(element: HTMLElement): number {
  const lineHeight = parseFloat(getComputedStyle(element).lineHeight)
  if (!(lineHeight > 0)) return 0
  // Where the figure has a line of its own, in a size of its own, it counts as the one line it is.
  const figure = element.querySelector<HTMLElement>('[data-title-figure]')
  const own = figure && getComputedStyle(figure).display === 'block' ? figure.getBoundingClientRect().height : 0
  return Math.round((element.getBoundingClientRect().height - own) / lineHeight) + (own > 0 ? 1 : 0)
}

/**
 * The name the phone's title shows: the whole name, unless it is long enough to be cut (see `nameCut`) and the title
 * would then take more than three lines, in which case it is cut as little as keeps the title to three. Measured on a
 * hidden copy of the heading, again whenever its width or its words change.
 */
export function useTitleName(
  heading: RefObject<HTMLHeadingElement | null>,
  words: TitleWords,
  narrow: boolean,
): string {
  const [shown, setShown] = useState(words.name)
  const [width, setWidth] = useState(0)
  const measure = narrow && words.cut === 'always'

  useLayoutEffect(() => {
    const element = heading.current?.parentElement
    if (!measure || !element || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => setWidth(element.getBoundingClientRect().width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [heading, measure])

  const { name: wholeName, lead, figure, after } = words
  useLayoutEffect(() => {
    const element = heading.current
    if (!measure || !element?.parentElement) return
    const probe = element.cloneNode(true) as HTMLElement
    probe.removeAttribute('id')
    probe.setAttribute('aria-hidden', 'true')
    // The heading's own width to the fraction: clientWidth rounds it, and a copy 0.2px wider fitted on three lines a title
    // that took four (a 46-letter name at 320px).
    const width = element.getBoundingClientRect().width
    Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', width: `${width}px` })
    element.parentElement.append(probe)
    const name = probe.querySelector<HTMLElement>('[data-title-name]')
    // What fits is only known once laid out, and setting it here, before paint, keeps a too-long title from showing.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShown(
      fitName(wholeName, (candidate) => {
        if (name) name.textContent = candidate
        return linesOf(probe) <= MAX_LINES
      }),
    )
    probe.remove()
    // The words other than the name are read through the copy of the heading, so they only start the measure again.
  }, [heading, measure, wholeName, lead, figure, after, width])

  return measure ? shown : wholeName
}
