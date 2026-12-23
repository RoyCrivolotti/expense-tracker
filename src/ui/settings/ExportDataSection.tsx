import { useId, useState } from 'react'
import type { ExpenseModel } from '../useExpenseData'
import { downloadTransactionsCsv } from '#src/data/exportCsv.ts'
import { ExportStuckError } from '#src/data/exportAllTransactions.ts'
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
 * Why the last export left no file: the transactions could not all be read (most often the connection), the server kept
 * sending the same ones back, or the file could not be written.
 */
type Failure = 'read' | 'stuck' | 'write'

const FAILURE_LINE: Record<Failure, string> = {
  read: 'Couldn’t read every transaction, so nothing was saved. Try again once you’re connected.',
  stuck: 'Something went wrong with the export, so nothing was saved. Try again in a moment.',
  write: 'Couldn’t save the file, so nothing was exported. Try again.',
}

/**
 * Writes the file, reading every transaction from the server first when the model holds only a window, and keeps why
 * the last export left no file. Making the file can throw (out of memory for a large ledger, a browser that will not
 * make one), and that says so too. A download that is cancelled or blocked after it starts throws nothing here.
 */
function useExportFile(model: ExpenseModel) {
  const [reading, setReading] = useState<number | null>(null)
  const [failed, setFailed] = useState<Failure | null>(null)
  const { exportAll } = model

  const save = (
    dataset: ExpenseModel['dataset'],
    opts: { month?: string },
  ) => {
    setFailed(null)
    try {
      downloadTransactionsCsv(dataset, opts)
    } catch {
      setFailed('write')
    }
  }

  const exportEverything = () => {
    if (!exportAll) return save(model.dataset, {})
    setFailed(null)
    setReading(exportAll.count)
    exportAll
      .read()
      .then(
        (transactions) => save({ ...model.dataset, transactions }, {}),
        (err: unknown) => setFailed(err instanceof ExportStuckError ? 'stuck' : 'read'),
      )
      .finally(() => setReading(null))
  }

  return { reading, failed, save, exportEverything }
}

/**
 * The month is written from the dataset, which holds it except offline on a window's copy that kept only its totals:
 * then there is nothing to write, and it says so. The whole ledger is written from the dataset too, unless the model
 * holds only a window of it: then every transaction is read from the server first, and the file is the same one the
 * dataset of every row would give.
 */
export function ExportDataSection({ model, month }: ExportDataProps) {
  const { reading, failed, save, exportEverything } = useExportFile(model)
  const { exportAll } = model
  const unsaved = monthUnsaved(model, month)
  const monthNote = useId()
  const allNote = useId()
  // Every transaction of a window is read from the server, so a window kept offline has nothing to write it from. Only
  // a window kept offline has `savedMonths`.
  const allOffline = exportAll !== undefined && model.savedMonths !== undefined

  return (
    <div>
      {/* Switched off with aria-disabled, not disabled, so that it can still be reached and its reason read out. */}
      <button
        type="button"
        className={styles.addBtn}
        aria-disabled={unsaved || undefined}
        aria-describedby={unsaved ? monthNote : undefined}
        onClick={() => !unsaved && save(model.dataset, { month })}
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
          {FAILURE_LINE[failed]}
        </p>
      )}
    </div>
  )
}
