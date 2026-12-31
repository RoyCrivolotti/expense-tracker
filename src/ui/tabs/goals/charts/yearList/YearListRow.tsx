import type { ReactNode } from 'react'
import { KEEPS_READING } from '#src/ui/charts/keepsReading.ts'
import { ChevronIcon } from '#src/ui/icons.tsx'
import styles from './YearList.module.css'

function linesInFull(count: number): string {
  if (count === 1) return 'the line in full'
  return count === 2 ? 'both lines in full' : `all ${count} lines in full`
}

function Words({ children, action }: { children: ReactNode; action: string }) {
  return (
    <>
      <span className={styles.say}>{children}</span>{' '}
      <span className={styles.action}>
        {action}
        <ChevronIcon className={styles.chevron} aria-hidden="true" />
      </span>
    </>
  )
}

function RestWords() {
  return <Words action="All figures">Press the chart to read any year</Words>
}

function YearWords({ year, count }: { year: string; count: number }) {
  return (
    <Words action="Open">
      <strong className={styles.year}>{year}</strong> · {linesInFull(count)}
    </Words>
  )
}

/**
 * Under a phone's chart, where a wider screen lists the lines: one row that opens the list for the year pressed, or
 * before one is pressed for the year the chips above the chart are for. It is as tall as the taller of the two things it
 * can say, both laid out in it, so a press moves nothing under it whatever the text size.
 */
export function YearListRow({
  year,
  widestYear,
  count,
  onOpen,
}: {
  /** The year pressed, by name; null while none is. */
  year: string | null
  /** The longest name a year of the chart has. */
  widestYear: string
  count: number
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      className={styles.row}
      aria-haspopup="dialog"
      {...KEEPS_READING}
      onClick={(e) => {
        // Safari does not focus a button that is tapped, and the sheet gives the focus back to what had it.
        e.currentTarget.focus({ preventScroll: true })
        onOpen()
      }}
    >
      <span className={styles.layer}>{year === null ? <RestWords /> : <YearWords year={year} count={count} />}</span>
      <span className={`${styles.layer} ${styles.room}`} aria-hidden="true">
        <RestWords />
      </span>
      <span className={`${styles.layer} ${styles.room}`} aria-hidden="true">
        <YearWords year={widestYear} count={count} />
      </span>
    </button>
  )
}
