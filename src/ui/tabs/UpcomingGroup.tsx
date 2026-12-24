import { useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { matchesQueryAmount, type AmountRange } from '#src/engine/index.ts'
import type { TransactionSeed } from '../actions'
import { PresenceValue } from '../components/Presence'
import type { Lookup } from '../format'
import { EXIT_MS } from '../hooks/motion'
import { ROWS_KEPT, ROWS_SHOWN_IN_FULL, toSeed } from './upcomingRows'
import { UpcomingListRow, UpcomingOptionsSheet } from './UpcomingListRow'
import type { MarkedSuggestion } from './useRecurringMarks'
import { dismissKey, useDismissedSuggestions, useSuggestionActions } from './upcomingDismissals'
import { RESULTS_ANCHOR_ID } from './scrollToResults'
import listStyles from '../components/TransactionList.module.css'
import cardStyles from './UpcomingCard.module.css'
import styles from './UpcomingGroup.module.css'

/**
 * What narrows the list besides the month: nothing; a search, which the charges are matched against as the payments
 * are (the description, or the amount the text reads as); or other filters, which a charge, not being a payment, can
 * never match.
 */
export type UpcomingNarrowing = null | { query: string; amount: AmountRange | undefined } | 'filtered'

function matchesSearch(
  s: MarkedSuggestion,
  search: { query: string; amount: AmountRange | undefined },
): boolean {
  return (
    matchesQueryAmount(s.amountCents, search.amount) || s.description.toLowerCase().includes(search.query.toLowerCase())
  )
}

/** With the focus's row gone and no row left, the list's own bar takes it. */
const focusResultsBar = () => document.getElementById(RESULTS_ANCHOR_ID)?.querySelector<HTMLElement>('button')?.focus()

/** Says there are charges due while filters leave the group out, so a quiet list never hides them unsaid. */
function HiddenWhileFiltered({ count }: { count: number }) {
  return (
    <p className={styles.hiddenNote}>
      {count} charge{count === 1 ? '' : 's'} due, hidden while filters are on.
    </p>
  )
}

interface Props {
  /** The charges due today; the engine has already dropped the ones that are too early or too late. */
  suggestions: MarkedSuggestion[]
  /** The budget month on screen; a charge that files under another one says which. */
  month: string
  today: string
  lookup: Lookup
  /** Whether a swipe uncovers Dismiss and Stop suggesting, as it uncovers Copy and Delete on a payment. */
  swipe: boolean
  /** Opens the add form: on a new row, or on the waiting bank push a charge's mark names. */
  onAdd: (seed: TransactionSeed) => void
  narrowing: UpcomingNarrowing
}

/**
 * The charges due now, as the first group of the transaction list: a heading that sticks as a day's does, and a row
 * each. It stands before the list rather than inside it, so the list's own rows, its paging and its windowing, and what
 * acts on them (selecting, the count and net spend, exporting) never see a charge that is not a payment yet. As on the
 * card it replaces, a long group keeps its first rows in view and folds the rest. A search shows the charges it
 * matches; other filters leave them out with a line that says so.
 */
export function UpcomingGroup({ suggestions, month, today, lookup, swipe, onAdd, narrowing }: Props) {
  const { visible: undismissed, setHidden } = useDismissedSuggestions(suggestions)
  const [options, setOptions] = useState<{ suggestion: MarkedSuggestion; index: number } | null>(null)
  const headingId = useId()
  const rows = useRef<HTMLDivElement>(null)
  const { handleDismiss, handleStop } = useSuggestionActions(rows, setHidden, focusResultsBar)

  if (narrowing === 'filtered')
    return undismissed.length > 0 ? <HiddenWhileFiltered count={undismissed.length} /> : null
  const visible = narrowing ? undismissed.filter((s) => matchesSearch(s, narrowing)) : undismissed
  if (visible.length === 0) return null

  const actionsFor = (
    s: MarkedSuggestion,
    index: number,
  ) => ({
    onAdd: () => onAdd(toSeed(s)),
    onDismiss: () => handleDismiss(s, index),
    onStop: () => handleStop(s, index),
  })
  const renderRow = (
    s: MarkedSuggestion,
    index: number,
  ) => (
    <UpcomingListRow
      key={dismissKey(s)}
      suggestion={s}
      forMonth={s.filedUnder === month ? null : s.filedUnder}
      today={today}
      lookup={lookup}
      swipe={swipe}
      onOptions={() => setOptions({ suggestion: s, index })}
      {...actionsFor(s, index)}
    />
  )

  return (
    <section className={listStyles.group} aria-labelledby={headingId}>
      {/* The same band and height as a day's heading, so the page keeps the list clear of it in one way. */}
      <div className={listStyles.dayHeaderRow} data-day-header>
        <h2 id={headingId} className={styles.heading}>
          Upcoming
        </h2>
      </div>
      <FoldedRows rowsRef={rows} visible={visible} renderRow={renderRow} />
      <PresenceValue value={options} exitMs={EXIT_MS.sheet}>
        {(open) => (
          <UpcomingOptionsSheet
            suggestion={open.suggestion}
            today={today}
            {...actionsFor(open.suggestion, open.index)}
            onClose={() => setOptions(null)}
          />
        )}
      </PresenceValue>
    </section>
  )
}

/** The rows, the first few in view and the rest folded behind "Show more" once there are more than a few. */
function FoldedRows({
  rowsRef,
  visible,
  renderRow,
}: {
  rowsRef: RefObject<HTMLDivElement | null>
  visible: MarkedSuggestion[]
  renderRow: (
    s: MarkedSuggestion,
    index: number,
  ) => ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const foldedRowsId = useId()
  const folds = visible.length > ROWS_SHOWN_IN_FULL
  const kept = folds ? visible.slice(0, ROWS_KEPT) : visible
  const folded = folds ? visible.slice(ROWS_KEPT) : []
  return (
    <>
      <div ref={rowsRef}>
        {kept.map((s, index) => renderRow(s, index))}
        {folds ? (
          <div
            id={foldedRowsId}
            className={expanded ? cardStyles.fold : `${cardStyles.fold} ${cardStyles.folded}`}
            // Kept in the DOM so it can fold; `inert` keeps touch, focus and screen readers out of the rows out of sight.
            inert={!expanded}
          >
            <div className={cardStyles.foldInner}>{folded.map((s, index) => renderRow(s, ROWS_KEPT + index))}</div>
          </div>
        ) : null}
      </div>
      {folds ? (
        <button
          type="button"
          className={cardStyles.moreBtn}
          aria-expanded={expanded}
          aria-controls={foldedRowsId}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? 'Show fewer' : `Show ${folded.length} more`}
        </button>
      ) : null}
    </>
  )
}
