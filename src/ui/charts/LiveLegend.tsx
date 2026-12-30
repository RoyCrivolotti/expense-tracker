import { lineKeyOf } from './lineKeyOf'
import styles from './LiveLegend.module.css'

export interface LiveLegendItem {
  label: string
  color: string
  dashed?: boolean
  /** The plan from today: drawn dotted, in the plan's colour. */
  dotted?: boolean
  /** The line does not reach the focused point: the row shows a dash, not a blank. */
  outOfRun?: boolean
  /** What the row says instead of the dash where there is something to say ("starts Jul 2027"). */
  status?: string
  /**
   * The year a line that has ended by the focused point ended in. The row then shows its last figure,
   * followed by that year, so the figure is not taken for one on the year pointed at.
   */
  endedIn?: string
  /** A second line under the label ("from Jul 2027"). */
  note?: string
  valueCents: number | null
  /** The series behind the row, when it can be toggled; a row with none cannot be hidden. */
  scenarioId?: number
  /**
   * What hides the row's line where it is not a saved scenario's: the one being edited, or the plan from today. Its row
   * is a button only with `everyRow`.
   */
  lineKey?: number
  /** Hidden on the chart: listed dimmed so it can be brought back. */
  hidden?: boolean
}

interface LiveLegendProps {
  items: LiveLegendItem[]
  /** Renders a value's cents; the caller already has its own money formatter and format. */
  formatValue: (cents: number) => string
  /** Makes each toggleable row a button, as chart legends usually are. */
  onToggle?: ((lineKey: number) => void) | undefined
  /** The rows of the line being edited and of the plan from today are buttons too, not only the saved scenarios'. */
  everyRow?: boolean | undefined
  /** One row under another, or side by side as chips where the chart is wide enough to hold them. */
  layout?: 'rows' | 'chips' | undefined
}

/** The name, and under it the row's note where it has one. */
function RowLabel({ item }: { item: LiveLegendItem }) {
  if (!item.note) {
    return (
      <span className={styles.label} title={item.label}>
        {item.label}
      </span>
    )
  }
  return (
    <span className={styles.labelStack}>
      <span className={styles.label} title={item.label}>
        {item.label}
      </span>
      <span className={styles.note}>{item.note}</span>
    </span>
  )
}

/** The figure, with the year an ended line ended in under it; a dash or a status where there is no figure. */
function RowValue({
  item,
  formatValue,
  plainHidden,
}: {
  item: LiveLegendItem
  formatValue: LiveLegendProps['formatValue']
  plainHidden: boolean
}) {
  return (
    <span className={item.outOfRun ? `${styles.value} ${styles.valueNone}` : styles.value}>
      {item.valueCents != null ? formatValue(item.valueCents) : item.outOfRun ? (item.status ?? '-') : ''}
      {/* A row that is a button says it in its name; this one has no other words for it. */}
      {plainHidden ? 'hidden' : null}
      {item.valueCents != null && item.endedIn ? <span className={styles.ended}> (ended {item.endedIn})</span> : null}
    </span>
  )
}

/** One legend row; a button when the row can hide or show its series. */
function LegendRow({
  item,
  onToggle,
  everyRow,
  formatValue,
}: {
  item: LiveLegendItem
  onToggle: LiveLegendProps['onToggle']
  everyRow: boolean
  formatValue: LiveLegendProps['formatValue']
}) {
  const key = everyRow ? lineKeyOf(item) : item.scenarioId
  const pressable = onToggle !== undefined && key !== undefined
  const body = (
    <>
      <SeriesSwatch
        color={item.color}
        {...(item.dashed ? { dashed: true } : {})}
        {...(item.dotted ? { dotted: true } : {})}
      />
      <RowLabel item={item} />
      <RowValue item={item} formatValue={formatValue} plainHidden={!pressable && item.hidden === true} />
    </>
  )
  if (pressable) {
    return (
      <li className={styles.rowItem}>
        <button
          type="button"
          className={
            item.hidden ? `${styles.row} ${styles.rowButton} ${styles.rowHidden}` : `${styles.row} ${styles.rowButton}`
          }
          aria-pressed={!item.hidden}
          aria-label={`${item.hidden ? 'Show' : 'Hide'} ${item.label} on chart`}
          onClick={() => onToggle(key)}
        >
          {body}
        </button>
      </li>
    )
  }
  return <li className={item.hidden ? `${styles.row} ${styles.rowHidden}` : styles.row}>{body}</li>
}

function DashedSwatch({ color }: { color: string }) {
  const stroke = 2
  const r = 2.4
  const o = 2
  return (
    <svg className={styles.dashedSwatch} viewBox="0 0 12 12" aria-hidden>
      <path
        d={`M ${o + r} ${o} A ${r} ${r} 0 0 0 ${o} ${o + r}`}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
      />
      <path
        d={`M ${12 - o - r} ${o} A ${r} ${r} 0 0 1 ${12 - o} ${o + r}`}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
      />
      <path
        d={`M ${12 - o} ${12 - o - r} A ${r} ${r} 0 0 1 ${12 - o - r} ${12 - o}`}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
      />
      <path
        d={`M ${o} ${12 - o - r} A ${r} ${r} 0 0 0 ${o + r} ${12 - o}`}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
      />
    </svg>
  )
}

function DottedSwatch({ color }: { color: string }) {
  return (
    <svg className={styles.dashedSwatch} viewBox="0 0 12 12" aria-hidden>
      {[2, 6, 10].map((cx) => (
        <circle key={cx} cx={cx} cy={6} r={1.3} fill={color} />
      ))}
    </svg>
  )
}

/** The swatch alone, for a caller drawing its own row around it (e.g. a breakdown heading). */
export function SeriesSwatch({
  color,
  dashed = false,
  dotted = false,
}: {
  color: string
  dashed?: boolean
  dotted?: boolean
}) {
  if (dotted) return <DottedSwatch color={color} />
  if (dashed) return <DashedSwatch color={color} />
  return <span className={styles.swatch} style={{ background: color }} aria-hidden />
}

/**
 * A chart legend where each row can show a live, per-focus value alongside its swatch and
 * label — the shape `ScenarioSeriesLegend` uses for the projection chart, generalized so any
 * chart can reuse the same row rendering. Callers own everything else about a legend
 * (a hint, a heading, extra rows below): this is only the row list.
 */
export function LiveLegend({ items, formatValue, onToggle, everyRow = false, layout = 'rows' }: LiveLegendProps) {
  if (items.length === 0) return null
  return (
    <ul className={layout === 'chips' ? `${styles.list} ${styles.chips}` : styles.list}>
      {items.map((item) => (
        <LegendRow
          key={item.scenarioId ?? item.label}
          item={item}
          onToggle={onToggle}
          everyRow={everyRow}
          formatValue={formatValue}
        />
      ))}
    </ul>
  )
}
