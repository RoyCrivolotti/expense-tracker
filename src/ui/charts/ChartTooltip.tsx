import { useRef, type CSSProperties, type MouseEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import styles from './charts.module.css'
import type { ReadingPoints } from './besidePoints'
import { dockedClass, dockedStyle } from './dockedPanel'
import { useDockedTooltip } from './useDockedTooltip'
import { useInBand } from './useInBand'
import { useTooltipPosition } from './useTooltipPosition'
import { useTooltipSide } from './useTooltipSide'
import { nameParts, type NameParts } from './tooltipNames'
import { SeriesSwatch } from './LiveLegend'

/** How much of its chart has to be on screen for a phone tooltip to be shown at all. */
const CHART_ON_SCREEN_SHARE = 0.4

export interface TooltipLine {
  label: string
  value: string
  color?: string | undefined
  tone?: 'income' | 'expense' | 'neutral'
  variant?: 'default' | 'detail'
  /** The year the line ended in, where it has: `value` is then its last figure, with a hollow ring before it. */
  endedIn?: string | undefined
  /** How its line is drawn, which a one-line card's key shows as the list beside the chart does. */
  dashed?: boolean | undefined
  dotted?: boolean | undefined
  /**
   * `value` is words ("starts Jul 2027"), not a figure. In a one-line card they may wrap under themselves where they
   * would otherwise leave the name no room; a figure never wraps.
   */
  status?: boolean | undefined
}

interface Anchor {
  x: number
  y: number
}

interface Props {
  title: string
  lines: TooltipLine[]
  anchor: Anchor | null
  /**
   * The chart a phone tooltip belongs to. It sits on the chart's edge, on the side with room
   * (see `useTooltipSide`), and is not shown while the chart is mostly off screen.
   */
  chart?: RefObject<HTMLElement | null>
  /**
   * Whether the docked panel may take whichever side has more room. False for a chart with its own list below it, which
   * the hand covers: the panel keeps above, drawn over the app's header if it needs that room, scrolling its rows where
   * they still do not fit, and goes below only where not even a short panel fits above (`sideKeepingAbove`). 'never'
   * keeps it above the same way but shows nothing where it would go below: for a chart whose list is in sight there, so
   * the panel is never drawn over it. Defaults to true.
   */
  dockBelow?: boolean | 'never' | undefined
  /**
   * What follows the chart that a docked panel may never cover: below the chart it goes under this, and it goes there
   * whenever it fits there whole and not above (`sideGoingPast`).
   */
  dockPast?: RefObject<HTMLElement | null> | undefined
  /**
   * A docked panel stays inside the card (`Card`) its chart is in, for a chart with another card's controls just under it:
   * where there is no room for it beside the chart, it lies over the chart's own edge, or up over the app's header, where
   * it hides the fewest of the points it is about, or beside them. Those are given here.
   */
  dockInside?: ReadingPoints | undefined
  /**
   * One row a line: each name on one line, cut where it does not fit (see `nameParts`), and its figure beside it, so a
   * card of many lines stays short. A cut name is still whole in the page, so a screen reader reads all of it.
   */
  oneLine?: boolean | undefined
  /** Names keep their line's own key (dashed or dotted, as in a one-line card) and wrap whole where they do not fit. */
  lineKeys?: boolean | undefined
  /**
   * The card takes the presses made on it, for a chart with a control where the card goes: let through, a press would
   * work a control nobody can see. Otherwise they reach the page under it. A floating card with no room above its
   * chart lies over the chart itself, and there it still lets the chart be read through it.
   */
  solid?: boolean | undefined
  /** Given the floating card, which is not inside its chart on the page, so the chart can tell a press on it. */
  cardRef?: RefObject<HTMLDivElement | null> | undefined
}

/** The chart keeps the focus it was read with: losing it closes the card, and the press would end on what is under it. */
const keepFocus = (e: MouseEvent) => e.preventDefault()

/**
 * What makes a solid card take the press on it. Safari gives a finger to the nearest thing that answers a click, from as
 * far as 10px inside the card, and a strip of an option can show past the card's edge. With an `onClick`, which React puts
 * on the element itself and not only on the page's root, the card is such a thing.
 */
const TAKES_THE_PRESS = { onMouseDown: keepFocus, onClick: () => {} }

/**
 * The one year every ended line ended in, said once in the title rather than on every row. Null where no line has ended,
 * or where they ended in different years, which each of those rows then says beside its figure.
 */
function sharedEnd(lines: TooltipLine[]): string | null {
  const years = new Set(lines.flatMap((line) => (line.endedIn ? [line.endedIn] : [])))
  return years.size === 1 ? [...years][0]! : null
}

/**
 * The key to a row's line. A one-line card, or one with `lineKeys`, draws the list's own (`SeriesSwatch`), dashed or
 * dotted as the line is, so where two colours look alike to someone, the shape still tells the open plan and the plan
 * from today apart.
 */
function Swatch({ line, keyed }: { line: TooltipLine; keyed: boolean }) {
  if (!line.color) return null
  if (keyed)
    return (
      <span className={styles.tooltipKey}>
        <SeriesSwatch color={line.color} dashed={line.dashed ?? false} dotted={line.dotted ?? false} />
      </span>
    )
  return <span className={styles.tooltipSwatch} style={{ background: line.color }} />
}

/** A name's first word, with the spaces after it, and the rest. */
function firstWord(text: string): [string, string] {
  const word = /^\S+\s*/.exec(text)?.[0] ?? ''
  return [word, text.slice(word.length)]
}

/** A middle of one or two letters ("a ") keeps its width: cut, it would leave an ellipsis as wide as itself. */
function middleClass(middle: string): string {
  return middle.trim().length > 2
    ? `${styles.tooltipNameHead} ${styles.tooltipNameGives}`
    : (styles.tooltipNameKept ?? '')
}

/**
 * A name in a one-line card. A name with a tail to keep is drawn in parts that give way in turn (`.tooltipNameGives`):
 * the middle of its start, the rest of the tail, the word where it parts from another name, and its first word last,
 * so "Buy… 20% down" reads where there is room, and "Buy… quart…" where there is less.
 */
function CutName({ parts }: { parts: NameParts }) {
  if (!parts.tail)
    return (
      <span className={styles.tooltipName}>
        <span className={styles.tooltipNameHead}>{parts.head}</span>
      </span>
    )
  const [first, middle] = firstWord(parts.head)
  const [parting, rest] = firstWord(parts.tail)
  return (
    <span className={styles.tooltipName}>
      <span className={styles.tooltipNameFirst}>{first}</span>
      {middle ? <span className={middleClass(middle)}>{middle}</span> : null}
      <span className={styles.tooltipNameTail}>{parting}</span>
      {rest ? <span className={styles.tooltipNameRest}>{rest}</span> : null}
    </span>
  )
}

/** `noted`: a one-line card's row that says beside its figure when its line ended, and may say it under it. */
function rowClass(
  line: TooltipLine,
  noted: boolean,
): string {
  const classes = [styles[`tooltip_${line.tone ?? 'neutral'}`]]
  if (line.variant === 'detail') classes.push(styles.tooltipDetail)
  if (noted) classes.push(styles.tooltipNoted)
  return classes.join(' ')
}

function TooltipBody({ title, lines, oneLine, lineKeys }: Pick<Props, 'title' | 'lines' | 'oneLine' | 'lineKeys'>) {
  const end = sharedEnd(lines)
  const names = oneLine ? nameParts(lines.map((line) => line.label)) : null
  return (
    <>
      <p className={styles.tooltipTitle}>
        {title}
        {end ? (
          <span className={styles.tooltipEnded}>
            {' · '}
            <span className={styles.tooltipEndedRing} />
            ended {end}
          </span>
        ) : null}
      </p>
      <ul className={oneLine ? `${styles.tooltipList} ${styles.tooltipOneLine}` : styles.tooltipList}>
        {lines.map((line, i) => (
          <li key={line.label} className={rowClass(line, oneLine === true && line.endedIn !== undefined && !end)}>
            <span className={styles.tooltipLabel}>
              <Swatch line={line} keyed={oneLine === true || lineKeys === true} />
              {names ? <CutName parts={names[i]!} /> : line.label}
            </span>
            <span className={line.status ? `${styles.tooltipValue} ${styles.tooltipStatus}` : styles.tooltipValue}>
              {line.endedIn ? <span className={styles.tooltipEndedRing} /> : null}
              {line.value}
              {line.endedIn && !end ? (
                <>
                  {' '}
                  <span className={styles.tooltipEnded}>(ended {line.endedIn})</span>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

function contentKey(
  title: string,
  lines: TooltipLine[],
) {
  return `${title}|${lines.map((line) => `${line.label}:${line.value}:${line.endedIn ?? ''}`).join('|')}`
}

/** Whether a floating card stands above its chart, where it may take presses without keeping them from the chart. */
function standsAbove(
  pos: { top: number } | null,
  anchor: Anchor | null,
): boolean {
  return pos !== null && anchor !== null && pos.top < anchor.y
}

function floatingStyle(pos: { left: number; top: number } | null): CSSProperties {
  return pos ? { ...pos, visibility: 'visible' } : { left: 0, top: 0, visibility: 'hidden' }
}

function FloatingTooltip({ title, lines, anchor, oneLine, lineKeys, solid, cardRef }: Props) {
  const own = useRef<HTMLDivElement>(null)
  const ref = cardRef ?? own
  const pos = useTooltipPosition(ref, anchor?.x ?? null, anchor?.y ?? null, contentKey(title, lines))
  const holds = solid === true && standsAbove(pos, anchor)

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={ref}
      className={holds ? `${styles.tooltipFixed} ${styles.tooltipSolid}` : styles.tooltipFixed}
      style={floatingStyle(pos)}
      role="tooltip"
      {...(holds && TAKES_THE_PRESS)}
    >
      <TooltipBody title={title} lines={lines} oneLine={oneLine} lineKeys={lineKeys} />
    </div>,
    document.body,
  )
}

type DockedProps = Omit<Props, 'anchor' | 'cardRef'>

/**
 * On a phone the tooltip is a panel on the chart's own edge, on the side with more room. It is
 * laid over the page rather than in it, so it takes no space and the chart never moves, and it
 * needs no scrolling to reach: tapping away to scroll is what closes it.
 *
 * Nothing about where it sits is stored. CSS puts it against the chart's edge, so it moves with
 * the chart, and the only choice, which edge, is made again from where the chart is now. An
 * offset worked out when it opened would be wrong as soon as the page scrolled, and covered the
 * chart or left the panel out of reach.
 *
 * A panel with too many rows for its side gets a cap from `useTooltipSide` and scrolls its own
 * rows instead of being drawn over the header or tab bar. `pointer-events` is switched back on
 * only then, or for a `solid` one, so the ordinary case (nearly all of them) still passes a tap
 * straight through to the page underneath, exactly as before.
 */
function DockedPanel(props: DockedProps) {
  const { title, lines, chart, dockBelow, dockPast, dockInside, oneLine, lineKeys, solid } = props
  const ref = useRef<HTMLDivElement>(null)
  // dockBelow left unset means true, so only an explicit false or 'never' keeps the panel above.
  const keepAbove = dockBelow === false || dockBelow === 'never'
  const content = contentKey(title, lines)
  const placement = useTooltipSide(chart, ref, content, keepAbove, dockPast, dockInside)
  const { side, maxHeight, squeezed, past, overHeader, beside } = placement
  // Below a chart whose list is in sight there, or kept to a room too small for a row on a short screen: laid out all
  // the same, since its height decides the side, but not shown.
  const heldBack = (dockBelow === 'never' && side === 'below') || (keepAbove && squeezed)
  return (
    <div
      ref={ref}
      className={dockedClass({ side, overHeader, beside, capped: maxHeight !== null, solid, heldBack })}
      style={dockedStyle(maxHeight, past)}
      role="tooltip"
      aria-hidden={heldBack || undefined}
      {...(solid && TAKES_THE_PRESS)}
    >
      <TooltipBody title={title} lines={lines} oneLine={oneLine} lineKeys={lineKeys} />
    </div>
  )
}

function DockedTooltip(props: DockedProps) {
  const { chart } = props
  // A panel is only as useful as the chart it belongs to: with the chart scrolled away it would
  // hang over whatever is there now. Where nothing can be observed it is shown.
  const chartOnScreen = useInBand(chart, CHART_ON_SCREEN_SHARE, { enabled: chart !== undefined, fallback: true })
  if (chart !== undefined && !chartOnScreen) return null
  return <DockedPanel {...props} />
}

export function ChartTooltip({ anchor, cardRef, ...props }: Props) {
  const docked = useDockedTooltip()

  if (docked) return <DockedTooltip {...props} />

  return <FloatingTooltip {...props} anchor={anchor} cardRef={cardRef} />
}
