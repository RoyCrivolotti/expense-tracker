import { useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import styles from './charts.module.css'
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
   * One row a line: each name on one line, cut where it does not fit (see `nameParts`), and its figure beside it, so a
   * card of many lines stays short. A cut name is still whole in the page, so a screen reader reads all of it.
   */
  oneLine?: boolean | undefined
}

/**
 * The one year every ended line ended in, said once in the title rather than on every row. Null where no line has ended,
 * or where they ended in different years, which each of those rows then says beside its figure.
 */
function sharedEnd(lines: TooltipLine[]): string | null {
  const years = new Set(lines.flatMap((line) => (line.endedIn ? [line.endedIn] : [])))
  return years.size === 1 ? [...years][0]! : null
}

/**
 * The key to a row's line. A one-line card draws the list's own (`SeriesSwatch`), dashed or dotted as the line is, so
 * where two colours look alike to someone, the shape still tells the open plan and the plan from today apart.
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

function TooltipBody({ title, lines, oneLine }: Pick<Props, 'title' | 'lines' | 'oneLine'>) {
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
          <li
            key={line.label}
            className={`${styles[`tooltip_${line.tone ?? 'neutral'}`]}${line.variant === 'detail' ? ` ${styles.tooltipDetail}` : ''}`}
          >
            <span className={styles.tooltipLabel}>
              <Swatch line={line} keyed={oneLine === true} />
              {names ? <CutName parts={names[i]!} /> : line.label}
            </span>
            <span className={line.status ? `${styles.tooltipValue} ${styles.tooltipStatus}` : styles.tooltipValue}>
              {line.endedIn ? <span className={styles.tooltipEndedRing} /> : null}
              {line.value}
              {line.endedIn && !end ? <span className={styles.tooltipEnded}> (ended {line.endedIn})</span> : null}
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

function FloatingTooltip({ title, lines, anchor, oneLine }: Props) {
  const key = contentKey(title, lines)
  const { ref, pos } = useTooltipPosition(anchor?.x ?? null, anchor?.y ?? null, key)

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={ref}
      className={styles.tooltipFixed}
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? 'visible' : 'hidden',
      }}
      role="tooltip"
    >
      <TooltipBody title={title} lines={lines} oneLine={oneLine} />
    </div>,
    document.body,
  )
}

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
 * only then, so the ordinary case (nearly all of them) still passes a tap straight through to the
 * page underneath, exactly as before.
 */
function DockedPanel({
  title,
  lines,
  chart,
  dockBelow,
  oneLine,
}: Pick<Props, 'title' | 'lines' | 'dockBelow' | 'oneLine'> & { chart: Props['chart'] | undefined }) {
  const ref = useRef<HTMLDivElement>(null)
  // dockBelow left unset means true, so only an explicit false or 'never' keeps the panel above.
  const keepAbove = dockBelow === false || dockBelow === 'never'
  const { side, maxHeight, squeezed } = useTooltipSide(chart, ref, contentKey(title, lines), keepAbove)
  const sideClass = side === 'above' ? styles.tooltipAbove : styles.tooltipBelow
  // Below a chart whose list is in sight there, or kept to a room too small for a row on a short screen: laid out all
  // the same, since its height decides the side, but not shown.
  const heldBack = (dockBelow === 'never' && side === 'below') || (keepAbove && squeezed)
  return (
    <div
      ref={ref}
      className={`${styles.tooltipDocked} ${sideClass}${keepAbove ? ` ${styles.tooltipOverHeader}` : ''}${maxHeight !== null ? ` ${styles.tooltipScrollable}` : ''}${heldBack ? ` ${styles.tooltipHeldBack}` : ''}`}
      style={maxHeight !== null ? { maxHeight } : undefined}
      role="tooltip"
      aria-hidden={heldBack || undefined}
    >
      <TooltipBody title={title} lines={lines} oneLine={oneLine} />
    </div>
  )
}

function DockedTooltip({
  title,
  lines,
  chart,
  dockBelow,
  oneLine,
}: Pick<Props, 'title' | 'lines' | 'dockBelow' | 'oneLine'> & { chart: Props['chart'] | undefined }) {
  // A panel is only as useful as the chart it belongs to: with the chart scrolled away it would
  // hang over whatever is there now. Where nothing can be observed it is shown.
  const chartOnScreen = useInBand(chart, CHART_ON_SCREEN_SHARE, { enabled: chart !== undefined, fallback: true })
  if (chart !== undefined && !chartOnScreen) return null
  return <DockedPanel title={title} lines={lines} chart={chart} dockBelow={dockBelow} oneLine={oneLine} />
}

export function ChartTooltip({ title, lines, anchor, chart, dockBelow, oneLine }: Props) {
  const docked = useDockedTooltip()

  if (docked) return <DockedTooltip title={title} lines={lines} chart={chart} dockBelow={dockBelow} oneLine={oneLine} />

  return <FloatingTooltip title={title} lines={lines} anchor={anchor} oneLine={oneLine} />
}
