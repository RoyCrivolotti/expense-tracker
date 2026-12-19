import { useCallback, useState } from 'react'
import type { ParsedExportRow, ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import type { ExpenseActions } from '../actions'
import { useToast } from '../hooks/useToast'
import { countOf, ImportStopped, importInChunks, type ImportReach } from './importInChunks'

/** A file whose import stopped: all its rows, those saved included, and how far it got. */
interface PartDone extends ImportReach {
  rows: ParsedExportRow[]
}

const doneWords = ({ rows: { length: total }, saved }: PartDone): string =>
  saved === 0 ? `Imported ${total} transactions` : `Imported the last ${total - saved} transactions, ${total} in all`

/**
 * Importing the rows of a parsed file in requests a server can run. One that stops part of the way leaves `result` with
 * the rows not saved, so that confirming again sends only those, and says how far it got.
 */
export function useImportRows(
  actions: ExpenseActions,
  result: ParseExportResult | null,
  setResult: (next: ParseExportResult | null) => void,
) {
  const { showToast } = useToast()
  /** The import this section has under way. */
  const [own, setOwn] = useState<{ saved: number; total: number } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [stopped, setStopped] = useState<string | null>(null)
  const [partDone, setPartDone] = useState<PartDone | null>(null)

  const clear = useCallback(() => {
    setDone(null)
    setStopped(null)
    setPartDone(null)
  }, [])

  const confirm = useCallback(async () => {
    if (!result || result.rows.length === 0) return
    const file = partDone ?? { rows: result.rows, saved: 0, maybe: 0 }
    const total = file.rows.length
    const run = async (): Promise<void> => {
      setOwn({ saved: file.saved, total })
      setStopped(null)
      await importInChunks(
        file.rows.map((row) => row.input),
        actions.createTransactions,
        { from: file, onReach: ({ saved }) => setOwn({ saved, total }) },
      )
      const message = doneWords(file)
      clear()
      setDone(message)
      setResult(null)
      showToast(message, 'success')
    }
    try {
      await run()
    } catch (error) {
      if (error instanceof ImportStopped) {
        const { imported: saved, maybe } = error
        setResult({ ...result, rows: file.rows.slice(saved) })
        setPartDone({ rows: file.rows, saved, maybe })
        setStopped(error.message)
        // What happened and what to do is on the page, where it stays; the toast only says that it stopped.
        showToast(saved === 0 ? 'Import stopped' : `Import stopped: ${saved} of ${total} imported`, 'error')
      } else {
        showToast(error instanceof Error ? error.message : 'Import failed', 'error')
      }
    } finally {
      setOwn(null)
    }
  }, [actions, clear, partDone, result, setResult, showToast])

  return {
    /** What the button says while an import goes on, null when none does. */
    progress: own && `Importing… ${countOf(own.saved)} of ${countOf(own.total)}`,
    done,
    stopped,
    confirm,
    clear,
  }
}
