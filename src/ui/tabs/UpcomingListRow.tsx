import { shortMonthLabel } from '#src/engine/index.ts'
import { formatCents } from '#src/engine/money.ts'
import { CategoryDisc } from '../components/CategoryDisc'
import { Modal } from '../components/Modal'
import type { Lookup } from '../format'
import { formatDayLabel, shortDayLabel } from '../format'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { useSwipeReveal } from '../hooks/useSwipeReveal'
import { daysUntilDue, dueLabel } from './dueLabel'
import type { MarkedSuggestion } from './useRecurringMarks'
import listStyles from '../components/TransactionList.module.css'
import styles from './UpcomingGroup.module.css'

/** What a row offers: Add (or Review, on a waiting bank push), and two ways to stop being shown it. */
export interface UpcomingActions {
  onAdd: () => void
  onDismiss: () => void
  onStop: () => void
}

interface RowProps extends UpcomingActions {
  suggestion: MarkedSuggestion
  /** The budget month Add files the charge under, when that is not the one on screen. */
  forMonth: string | null
  today: string
  lookup: Lookup
  /** Dismiss and Stop suggesting are also behind a swipe on a touch screen, as Copy and Delete are on a payment. */
  swipe: boolean
  /** A tap on the row: the sheet with all three actions, which a keyboard, a mouse and a screen reader reach alike. */
  onOptions: () => void
}

/** A date as one word, so "23 Nov" never breaks across lines. */
const day = (iso: string) => shortDayLabel(iso).replace(' ', '\u00a0')

/** When it is due and what files it, then what a waiting bank push or a row logged under another name says about it. */
function RowLines({
  suggestion,
  forMonth,
  today,
  lookup,
}: Pick<RowProps, 'suggestion' | 'forMonth' | 'today' | 'lookup'>) {
  const daysUntil = daysUntilDue(suggestion.predictedDate, today)
  const mark = suggestion.mark
  return (
    <span className={styles.lines}>
      <span className={styles.desc}>{suggestion.description}</span>
      <span className={styles.meta}>
        <span className={daysUntil < 0 ? styles.late : daysUntil === 0 ? styles.today : undefined}>
          {dueLabel(daysUntil)}
        </span>
        <span>{lookup.categoryName(suggestion.categoryId)}</span>
        {forMonth ? <span className={styles.forMonth}>For {shortMonthLabel(forMonth)}</span> : null}
        <span>{formatDayLabel(suggestion.predictedDate)}</span>
      </span>
      {mark?.push ? <span className={styles.captured}>Captured from your bank</span> : null}
      {mark?.maybeAdded ? (
        <span className={styles.maybe}>
          Maybe already added on {day(mark.maybeAdded.date)} as {mark.maybeAdded.description}
        </span>
      ) : null}
    </span>
  )
}

/** "Due tomorrow · Fri 16 Oct", as the sheet's subtitle. */
function whenDue(
  suggestion: MarkedSuggestion,
  today: string,
): string {
  return `${dueLabel(daysUntilDue(suggestion.predictedDate, today))} · ${formatDayLabel(suggestion.predictedDate)}`
}

/** Every action a charge has, as plain buttons. Each closes the sheet first. */
export function UpcomingOptionsSheet({
  suggestion,
  today,
  onAdd,
  onDismiss,
  onStop,
  onClose,
}: UpcomingActions & { suggestion: MarkedSuggestion; today: string; onClose: () => void }) {
  const then = (fn: () => void) => () => {
    onClose()
    fn()
  }
  return (
    <Modal title={suggestion.description} subtitle={whenDue(suggestion, today)} onClose={onClose}>
      <div className={styles.options}>
        <button type="button" className={styles.optionPrimary} onClick={then(onAdd)}>
          {suggestion.mark?.push ? 'Review from your bank' : 'Add'}
        </button>
        <button type="button" className={styles.option} onClick={then(onDismiss)}>
          Dismiss
        </button>
        <button type="button" className={styles.option} onClick={then(onStop)}>
          Stop suggesting
        </button>
      </div>
    </Modal>
  )
}

/** The two actions a swipe uncovers, behind the row. */
function SwipeActions({
  description,
  shown,
  onDismiss,
  onStop,
}: {
  description: string
  shown: boolean
  onDismiss: () => void
  onStop: () => void
}) {
  return (
    <div className={listStyles.swipeActions} style={{ visibility: shown ? 'visible' : 'hidden' }} aria-hidden={!shown}>
      <button type="button" className={listStyles.copyAction} onClick={onDismiss}>
        Dismiss
      </button>
      <button
        type="button"
        className={listStyles.deleteAction}
        onClick={onStop}
        aria-label={`Stop suggesting ${description}`}
      >
        Stop
      </button>
    </div>
  )
}

/**
 * One charge that is due, in the list's Upcoming group: its category, what it is and when, its amount and Add. It is not
 * a payment yet, so nothing that acts on payments (selecting, the totals, exporting) ever sees it.
 */
export function UpcomingListRow(props: RowProps) {
  const { suggestion, lookup, onOptions, onAdd, onDismiss, onStop } = props
  const format = useMoneyFormat()
  const swipe = useSwipeReveal(props.swipe, 2)
  const review = Boolean(suggestion.mark?.push)
  const act = (fn: () => void) => () => {
    swipe.reset()
    fn()
  }
  return (
    <div className={listStyles.swipeWrap} data-row>
      <SwipeActions
        description={suggestion.description}
        shown={swipe.offset < 0}
        onDismiss={act(onDismiss)}
        onStop={act(onStop)}
      />
      <div
        className={`${listStyles.swipeSlide}${swipe.isDragging ? ` ${listStyles.swipeSlideDragging}` : ''}`}
        style={{ transform: `translate3d(${swipe.offset}px, 0, 0)` }}
        onTouchStart={(e) => swipe.onTouchStart(e.touches[0]?.clientX ?? 0)}
        onTouchMove={(e) => swipe.onTouchMove(e.touches[0]?.clientX ?? 0)}
        onTouchEnd={() => swipe.onTouchEnd()}
        onTouchCancel={() => swipe.onTouchCancel()}
      >
        <div className={styles.row}>
          <button
            type="button"
            className={styles.rowMain}
            aria-haspopup="dialog"
            data-row-focus
            onClick={() => {
              if (swipe.consumeSuppressedClick()) return
              if (swipe.offset < 0) return swipe.reset()
              onOptions()
            }}
          >
            <CategoryDisc category={lookup.category(suggestion.categoryId)} className={styles.disc} />
            <RowLines {...props} />
          </button>
          <span className={styles.end}>
            <span className={styles.amount}>{formatCents(suggestion.amountCents, format)}</span>
            <button
              type="button"
              className={styles.addBtn}
              onClick={act(onAdd)}
              aria-label={review ? `Review ${suggestion.description} from your bank` : `Add ${suggestion.description}`}
            >
              {review ? 'Review' : 'Add'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
