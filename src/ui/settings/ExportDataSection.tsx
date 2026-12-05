import { useId, useState } from 'react'
import type { ExpenseModel } from '../useExpenseData'
import { downloadTransactionsCsv } from '#src/data/exportCsv.ts'
import { fullMonthLabel } from '#src/engine/index.ts'
import { monthUnsaved, unsavedExportLine } from '../analytics/unsavedMonths'
import styles from '../definitions/definitions.module.css'
import own from './ExportDataSection.module.css'

interface ExportDataProps {
  model: ExpenseModel
  month: string
}

const COUNT = new Intl.NumberFormat()

/**
 * The month is written from the dataset, which holds it except offline on a window's copy that kept only its totals:
 * then there is nothing to write, and it says so. The whole ledger is written from the dataset too, unless the model
 * holds only a window of it: then every transaction is read from the server first, and the file is the same one a
 * ledger held in full would give.
 */
export function ExportDataSection({ model, month }: ExportDataProps) {
  const [reading, setReading] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const { exportAll } = model
  const unsaved = monthUnsaved(model, month)
  const monthNote = useId()
  const allNote = useId()
  // Every transaction of a window is read from the server, so a window kept offline has nothing to write it from. Only
  // a window kept offline has `savedMonths`.
  const allOffline = exportAll !== undefined && model.savedMonths !== undefined

  const exportEverything = () => {
    if (!exportAll) return downloadTransactionsCsv(model.dataset, {})
    setFailed(false)
    setReading(exportAll.count)
    exportAll
      .read()
      .then(
        (transactions) => downloadTransactionsCsv({ ...model.dataset, transactions }, {}),
        () => setFailed(true),
      )
      .finally(() => setReading(null))
  }

  return (
    <div>
      {/* Switched off with aria-disabled, not disabled, so that it can still be reached and its reason read out. */}
      <button
        type="button"
        className={styles.addBtn}
        aria-disabled={unsaved || undefined}
        aria-describedby={unsaved ? monthNote : undefined}
        onClick={() => !unsaved && downloadTransactionsCsv(model.dataset, { month })}
      >
        Export {month} to CSV
      </button>
      {unsaved && (
        <p id={monthNote} className={own.note}>
          {unsavedExportLine(fullMonthLabel(month))}
        </p>
      )}
      <button
        type="button"
        className={styles.addBtn}
        disabled={reading !== null}
        aria-disabled={allOffline || undefined}
        aria-describedby={allOffline ? allNote : undefined}
        onClick={() => !allOffline && exportEverything()}
      >
        {reading === null ? 'Export all transactions to CSV' : `Exporting ${COUNT.format(reading)} rows…`}
      </button>
      {allOffline && (
        <p id={allNote} className={own.note}>
          Exporting every transaction needs a connection.
        </p>
      )}
      {failed && (
        <p role="alert" className={own.error}>
          Couldn’t read every transaction, so nothing was saved. Try again once you’re connected.
        </p>
      )}
    </div>
  )
}
