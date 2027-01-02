import { clampPx, onDevicePixels, placementToPx, pxToPlacement, type Placement, type Point } from './cardPlacement'
import { controlMost, effectiveScale, scaledSize, scrollFrame } from './cardScale'
import type { Size } from './useElementSize'

export interface CardElements {
  /** The box the card is moved about in. */
  stage: HTMLElement
  /**
   * The card as a whole: given its size and its place here, and nothing else. With `data-scrolls` what it says scrolls in
   * it, `--scroll-width` wide with the corner's strip, and is not made smaller to fit, and its controls are at most `--control-most` tall.
   */
  card: HTMLElement
  /** The controls along the card's top, which are not scaled. */
  bar: HTMLElement
  /** What the card says, laid out at its own size and drawn scaled. */
  content: HTMLElement
  /** What resizes the card: over the corner of one shown whole, and in a strip of its own beside one that scrolls. */
  corner: HTMLElement
}

/** The scale asked for, or null until it has been: one for a card shown whole, one for a card that scrolls. */
export interface ScaleChoice {
  whole: number | null
  scrolls: number | null
}

export interface CardLayout {
  box: () => Size
  size: () => Size
  at: () => Point
  scale: () => number
  /** The size the content is laid out at, or as much of it as a card that scrolls shows at once, before it is scaled. */
  natural: () => Size
  /** Size and place from what is known: the content, the box and the placement. */
  refresh: () => void
  /** A position, written as it is (a drag has already held it inside the box). */
  moveTo: (to: Point) => void
  /** A step, held inside the box, and remembered. */
  shift: (step: Point) => void
  /** A size, held to what is allowed, from where the card's top left is; what was asked for is kept. */
  rescale: (scale: number) => void
  /** Where the card is now, as a share of the room it has in the box and size that are given. */
  remember: (
    box: Size,
    size: Size,
  ) => void
}

/** Hundredths of a pixel, which is more than a screen can show and less than a float's own noise. */
const px = (value: number) => `${Math.round(value * 100) / 100}px`

/** What is read from the page, each time it is asked for. */
function measures({ stage, card, bar, content, corner }: CardElements) {
  const box = (): Size => ({ width: stage.clientWidth, height: stage.clientHeight })
  const scrolls = () => card.dataset.scrolls !== undefined
  // The controls of a card that scrolls: with its own border, or one just as tall as what it says would scroll by that much.
  const around = (): Size => {
    const border = (bar.parentElement?.clientTop ?? 0) * 2
    return { width: corner.offsetWidth + border, height: bar.offsetHeight + border }
  }
  const chrome = (): Size => (scrolls() ? around() : { width: 0, height: bar.offsetHeight })
  const least = () => (scrolls() ? around().height + corner.offsetHeight : 0)
  const frame = () => scrollFrame(box(), around())
  const natural = (): Size => {
    const whole = { width: content.offsetWidth, height: content.offsetHeight }
    return scrolls() ? { ...whole, height: Math.min(whole.height, frame().height) } : whole
  }
  return { box, scrolls, chrome, least, frame, natural }
}

/**
 * Where a floating card is and how big. The card is sized here, from its content's own size and the
 * box, and placed by a share of the room it has, so that when either changes it is put back
 * where it was. It is written to the elements directly: a drag or a resize has no React state, and
 * nothing is read that has been written by the same step, so a move is one write and no layout.
 *
 * `choice` is the scale the person has asked for (null until they have): kept by the caller, so that
 * it outlives the card. A card that scrolls has its own, or making a card that was drawn small to fit a little larger
 * would make one that scrolls smaller than it is.
 */
export function createLayout(
  elements: CardElements,
  placement: { current: Placement },
  choice: { current: ScaleChoice },
): CardLayout {
  let at: Point = { x: 0, y: 0 }
  let size: Size = { width: 0, height: 0 }
  let scale = 1
  const { box, scrolls, chrome, least, frame, natural } = measures(elements)
  const { card, content } = elements
  const kind = () => (scrolls() ? 'scrolls' : 'whole')

  const resize = (wanted: number | null) => {
    const own = natural()
    scale = effectiveScale(wanted, box(), own, chrome(), scrolls())
    size = scaledSize(own, chrome(), scale, least())
    content.style.transform = `scale(${scale})`
    card.style.width = px(size.width)
    card.style.height = px(size.height)
  }
  const place = (to: Point) => {
    at = clampPx(onDevicePixels(to, window.devicePixelRatio || 1), box(), size)
    card.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`
  }
  const remember = (
    inBox: Size,
    ofSize: Size,
  ) => {
    placement.current = pxToPlacement(at, inBox, ofSize, placement.current)
  }

  return {
    box,
    size: () => size,
    at: () => at,
    scale: () => scale,
    natural,
    refresh() {
      // For the style sheet, which gives them to the controls and the content of a card that scrolls. Written to the
      // content here they would change what the observer that calls this is watching, which browsers report as an error.
      card.style.setProperty('--control-most', px(controlMost(box())))
      // With the strip, whose own width changes with the kind of card, and so a frame before this is called.
      card.style.setProperty('--scroll-width', px(frame().width + elements.corner.offsetWidth))
      resize(choice.current[kind()])
      place(placementToPx(placement.current, box(), size))
    },
    moveTo(to) {
      at = to
      card.style.transform = `translate3d(${to.x}px, ${to.y}px, 0)`
    },
    shift(step) {
      place({ x: at.x + step.x, y: at.y + step.y })
      remember(box(), size)
    },
    rescale(wanted) {
      resize(wanted)
      choice.current[kind()] = scale
      place(at)
    },
    remember,
  }
}
