import { MAX_ROWS_PER_REQUEST } from '../domain/data/ledgerParts'
import { fullMonthLabel } from '../domain/engine/dates'
import styles from './access/AccessScreen.module.css'

/** Shown in place of the app for a ledger with a month (`YYYY-MM`) of more rows than one request returns. */
export function OversizedMonthScreen({ month }: { month: string }) {
  const most = MAX_ROWS_PER_REQUEST.toLocaleString('en-US')
  return (
    <div className={styles.center}>
      <h1 className={styles.title}>Can&apos;t open this ledger</h1>
      <p className={styles.body}>
        {fullMonthLabel(month)} has more than {most} transactions, and the app can read at most {most} in one month.
        Nothing is lost. To open it again, restore the last backup from before they were added.
      </p>
    </div>
  )
}
