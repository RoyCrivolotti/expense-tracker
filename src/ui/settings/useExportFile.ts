import { useState } from 'react'
import { ExportStuckError } from '#src/data/exportAllTransactions.ts'
import { downloadTransactionsCsv } from '#src/data/exportCsv.ts'
import type { ExpenseModel } from '../expenseModel'
import { useHoldUpdateReload } from '../hooks/updateReloadHold'

/**
 * Why the last export left no file: the transactions could not all be read (most often the connection), the server kept
 * sending the same ones back, or the file could not be written.
 */
type Failure = 'read' | 'stuck' | 'write'

export const FAILURE_LINE: Record<Failure, string> = {
  read: 'Couldn’t read every transaction, so nothing was saved. Try again once you’re connected.',
  stuck: 'Something went wrong with the export, so nothing was saved. Try again in a moment.',
  write: 'Couldn’t save the file, so nothing was exported. Try again.',
}

/**
 * Writes the file, reading every transaction from the server first when the model holds only a window, and keeps why
 * the last export left no file. Making the file can throw (out of memory for a large ledger, a browser that will not
 * make one), and that says so too. A download that is cancelled or blocked after it starts throws nothing here.
 */
export function useExportFile(model: ExpenseModel) {
  const [reading, setReading] = useState<number | null>(null)
  const [failed, setFailed] = useState<Failure | null>(null)
  useHoldUpdateReload(reading !== null)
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
