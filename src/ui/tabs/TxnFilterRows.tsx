import { CloseIcon, FilterIcon } from '../icons'
import { DateInput } from '../components/DateInput'
import { SegmentedControl } from '../components/SegmentedControl'
import type { TxnDateScope } from './txnDateScope'
import styles from './tabs.module.css'

const DATE_SCOPE_OPTIONS: { value: TxnDateScope; label: string }[] = [
  { value: 'budgetMonth', label: 'Month' },
  { value: 'last3Months', label: '3 months' },
  { value: 'allDates', label: 'All' },
  { value: 'custom', label: 'Custom' },
]

/**
 * Laid over a field that is locked while rows are selected, so a tap says why: a disabled
 * input or select never receives the click. A real button, so it is labelled and reachable.
 */
export function LockShield({ label, onPress }: { label: string; onPress?: (() => void) | undefined }) {
  return <button type="button" className={styles.lockShield} onClick={onPress} aria-label={label} />
}

/** A magnifying glass, drawn like the icons in `../icons` (that file is at its size limit). */
function SearchIcon({ className }: { className: string | undefined }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.4-4.4" />
    </svg>
  )
}

export function SearchRow({
  query,
  selectMode,
  onQuery,
  onLockedPress,
}: {
  query: string
  selectMode: boolean
  onQuery: (value: string) => void
  /** Pressing the locked search box: say why nothing happens. */
  onLockedPress?: (() => void) | undefined
}) {
  return (
    <div className={styles.searchWrap}>
      {/* The hint names what is searched; the glass and the name say it is a search. */}
      <SearchIcon className={styles.searchIcon} />
      <input
        className={styles.search}
        type="text"
        inputMode="search"
        aria-label="Search transactions"
        placeholder="Description, notes or amount"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        disabled={selectMode}
      />
      {query && !selectMode && (
        <button type="button" className={styles.searchClear} onClick={() => onQuery('')} aria-label="Clear search">
          <CloseIcon />
        </button>
      )}
      {selectMode ? <LockShield label="Search is locked while rows are selected" onPress={onLockedPress} /> : null}
    </div>
  )
}

export function SelectToggle({
  selectMode,
  selectBusy = false,
  canSelect,
  onToggleSelectMode,
}: {
  selectMode: boolean
  /** A bulk action is running, and leaving select mode would not stop it. */
  selectBusy?: boolean
  canSelect: boolean
  onToggleSelectMode: () => void
}) {
  // A selection already under way can always be cancelled, even once the app has gone
  // read-only and could not start a new one.
  if (!canSelect && !selectMode) return null
  return (
    <button type="button" className={styles.selectBtn} onClick={onToggleSelectMode} disabled={selectMode && selectBusy}>
      {selectMode ? 'Cancel' : 'Select'}
    </button>
  )
}

export function FilterToggle({
  expanded,
  onToggle,
  secondaryFilterCount,
  selectMode,
  onLockedPress,
}: {
  expanded: boolean
  onToggle: () => void
  secondaryFilterCount: number
  selectMode: boolean
  onLockedPress?: (() => void) | undefined
}) {
  const active = secondaryFilterCount > 0
  return (
    <button
      type="button"
      className={`${styles.filterToggle}${active ? ` ${styles.filterToggleActive}` : ''}`}
      onClick={selectMode ? onLockedPress : onToggle}
      {...(selectMode ? { 'aria-disabled': true } : {})}
      aria-expanded={expanded}
    >
      <FilterIcon className={styles.filterToggleIcon} aria-hidden="true" />
      <span className={styles.filterToggleText}>Filters</span>
      {active ? (
        <span className={styles.filterToggleBadge} aria-label={`${secondaryFilterCount} active filters`}>
          {secondaryFilterCount}
        </span>
      ) : null}
    </button>
  )
}

export function DateScopeRow({
  dateScope,
  customDateFrom,
  customDateTo,
  selectMode,
  onDateScope,
  onCustomDateFrom,
  onCustomDateTo,
  onTrapPausedChange,
}: {
  dateScope: TxnDateScope
  customDateFrom: string
  customDateTo: string
  selectMode: boolean
  onDateScope: (value: TxnDateScope) => void
  onCustomDateFrom: (value: string) => void
  onCustomDateTo: (value: string) => void
  onTrapPausedChange?: ((paused: boolean) => void) | undefined
}) {
  return (
    <div className={styles.dateScopeBlock}>
      <SegmentedControl
        options={DATE_SCOPE_OPTIONS}
        value={dateScope}
        onChange={onDateScope}
        ariaLabel="Date scope"
        layout="bar"
        disabled={selectMode}
      />
      {dateScope === 'custom' ? (
        <div className={styles.selectRow}>
          <DateInput
            value={customDateFrom}
            onChange={onCustomDateFrom}
            disabled={selectMode}
            ariaLabel="From date"
            onTrapPausedChange={onTrapPausedChange}
          />
          <DateInput
            value={customDateTo}
            onChange={onCustomDateTo}
            disabled={selectMode}
            ariaLabel="To date"
            onTrapPausedChange={onTrapPausedChange}
          />
        </div>
      ) : null}
    </div>
  )
}
