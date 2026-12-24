import type { ReactNode } from 'react'
import { PresenceValue } from '#src/ui/components/Presence.tsx'
import { EXIT_MS, exitVars } from '#src/ui/hooks/motion.ts'
import { useExit } from '#src/ui/hooks/usePresence.ts'
import { yearLabel } from '../yearLabel'
import styles from './ScenarioSeriesLegend.module.css'

interface ReadYearRowsProps {
  activeYear: number | null | undefined
  calendarOrigin: string | null | undefined
  /** How to read a year, said until one is. */
  hint: string
  /** Every line's figure for the year, as the list has always set them. */
  rows: ReactNode
  onClear: () => void
}

/**
 * A phone's list under the chart where the scenarios' chips are above it: how to read a year until one is pressed,
 * then that year's rows, which come in and leave again with it. The chart above does not move for either, and the
 * leaving rows fade over the hint coming back, in the one place.
 */
export function ReadYearRows({ activeYear, calendarOrigin, hint, rows, onClear }: ReadYearRowsProps) {
  const read = activeYear != null ? { year: activeYear, rows } : null
  return (
    <div className={styles.readStack}>
      {read === null ? <p className={styles.hint}>{hint}</p> : null}
      <PresenceValue value={read} exitMs={EXIT_MS.fade}>
        {(held) => (
          <ReadYear
            label={calendarOrigin ? yearLabel(held.year, calendarOrigin) : `Year ${held.year}`}
            rows={held.rows}
            onClear={onClear}
          />
        )}
      </PresenceValue>
    </div>
  )
}

function ReadYear({ label, rows, onClear }: { label: string; rows: ReactNode; onClear: () => void }) {
  const { leaving, exitMs } = useExit()
  return (
    <div
      className={leaving ? `${styles.read} ${styles.readLeaving}` : styles.read}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
    >
      <div className={styles.readHead}>
        <p className={styles.yearHeader}>{label}</p>
        {/* Out of the Tab order: leaving the chart by keyboard lets go of the year already, and Escape does on it. */}
        <button
          type="button"
          className={`${styles.clear} tapActive`}
          tabIndex={-1}
          aria-label={`Clear ${label}`}
          onClick={onClear}
        >
          Clear
        </button>
      </div>
      {rows}
    </div>
  )
}
