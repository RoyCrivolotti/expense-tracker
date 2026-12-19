import { fullMonthLabel, shortMonthFullYearLabel } from '#src/engine/dates.ts'
import styles from './MonthPicker.module.css'

interface MonthPickerProps {
  months: string[]
  value: string
  onChange: (month: string) => void
  /**
   * Set while the current tab is selecting rows. Changing month would change the list under
   * the selection, which every other control on that list already refuses to do. The buttons
   * stay pressable so `onLockedPress` can say why: a disabled button never gets the click.
   */
  locked?: boolean
  onLockedPress?: (() => void) | undefined
  /** The months whose rows are saved on this device, when only some are: the month shown is marked as saved or not. */
  saved?: ReadonlySet<string> | undefined
}

/** Offline, with only some months' rows saved here: a filled dot for a month that is, a hollow one for the rest. */
function SavedMark({ saved }: { saved: boolean }) {
  return (
    <span
      role="img"
      className={saved ? styles.saved : styles.unsaved}
      aria-label={saved ? 'Available offline' : 'Not available offline'}
    />
  )
}

/** The month in full, and the short form a phone shows in its place. The full one stays for a screen reader. */
function MonthLabel({ month }: { month: string }) {
  return (
    <span className={styles.label}>
      <span className={styles.full}>{fullMonthLabel(month)}</span>
      <span className={styles.short} aria-hidden>
        {shortMonthFullYearLabel(month)}
      </span>
    </span>
  )
}

export function MonthPicker({ months, value, onChange, locked = false, onLockedPress, saved }: MonthPickerProps) {
  const index = months.indexOf(value)
  const latestMonth = months[months.length - 1]
  const showLatest = latestMonth !== undefined && value !== latestMonth
  const go = (delta: number) => {
    const next = months[index + delta]
    if (next) onChange(next)
  }
  // Locked, all three answer alike, even one already at the end of the range.
  const press = (action: () => void) => () => {
    if (locked) onLockedPress?.()
    else action()
  }
  const lockedState = locked ? ({ 'aria-disabled': true } as const) : {}
  return (
    <div className={styles.picker}>
      <button
        type="button"
        onClick={press(() => go(-1))}
        disabled={!locked && index <= 0}
        {...lockedState}
        aria-label="Previous month"
      >
        ‹
      </button>
      <MonthLabel month={value} />
      {saved && <SavedMark saved={saved.has(value)} />}
      <button
        type="button"
        onClick={press(() => go(1))}
        disabled={!locked && (index < 0 || index >= months.length - 1)}
        {...lockedState}
        aria-label="Next month"
      >
        ›
      </button>
      {showLatest ? (
        <button
          type="button"
          onClick={press(() => onChange(latestMonth))}
          {...lockedState}
          aria-label="Go to latest budget month"
        >
          »
        </button>
      ) : null}
    </div>
  )
}
