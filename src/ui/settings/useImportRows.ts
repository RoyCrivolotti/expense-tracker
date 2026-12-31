import { useCallback, useState } from 'react'
import type { ParseExportError, ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import type { ExpenseActions } from '../actions'
import { useAccountOwner } from '../hooks/accountOwner'
import { holdUpdateReload, useHoldUpdateReload } from '../hooks/updateReloadHold'
import { useToast } from '../hooks/useToast'
import { countOf, ImportStopped, importInChunks, type ImportReach } from './importInChunks'
import { notesDuring } from './importFile'
import { importNoteKey, parseImportNotes, readImportNotes, whileImporting, writeImportNotes } from './importNote'
import { useImportNotes } from './useImportNotes'

/** A file whose import stopped: all its rows, those saved included, and how far it got. */
interface PartDone extends ImportReach, ParseExportResult {
  /** Of the request that stopped it, to send again. */
  key?: string
}

/** An import that has ended: what it says, and the lines of the file it skipped, which stay in view until another file. */
export interface ImportDone {
  words: string
  skipped: ParseExportError[]
  /** Every row of the file is in the ledger now. */
  imported: number
}

const transactions = (n: number): string => `${n} ${n === 1 ? 'transaction' : 'transactions'}`

const doneWords = ({ rows: { length: total }, saved }: PartDone): string =>
  saved === 0 ? `Imported ${transactions(total)}` : `Imported the last ${transactions(total - saved)}, ${total} in all`

/**
 * Sends the rows with the notes kept up to date. An import that saved nothing leaves them as they were. The app does not
 * reload itself meanwhile, also once Settings is left, since the import goes on.
 */
async function importNoted(
  key: string,
  file: PartDone,
  send: ExpenseActions['createTransactions'],
  onSaved: (saved: number) => void,
): Promise<void> {
  const notes = parseImportNotes(readImportNotes(key))
  const during = notesDuring(notes, file)
  const release = holdUpdateReload()
  await importInChunks(
    file.rows.map((row) => row.input),
    send,
    {
      from: file,
      onReach: (reach) => {
        writeImportNotes(key, reach.maybe === 0 ? notes : during.at(reach))
        onSaved(reach.saved)
      },
    },
  ).finally(release)
  writeImportNotes(key, during.others)
}

/**
 * Importing the rows of a parsed file in requests a server can run. One that stops part of the way leaves `result` with
 * the rows not saved, so that confirming again sends only those, and says how far it got. `notes` are of imports this
 * section can no longer go on with: the page was loaded again, or a file was chosen since.
 */
export function useImportRows(
  actions: ExpenseActions,
  result: ParseExportResult | null,
  setResult: (next: ParseExportResult | null) => void,
) {
  const { showToast } = useToast()
  const key = importNoteKey(useAccountOwner())
  const { running, stopped: notes, dismiss } = useImportNotes(key)
  /** The import this section has under way. */
  const [own, setOwn] = useState<{ saved: number; total: number } | null>(null)
  const [done, setDone] = useState<ImportDone | null>(null)
  const [stopped, setStopped] = useState<string | null>(null)
  const [partDone, setPartDone] = useState<PartDone | null>(null)
  // Rows to confirm, or left by an import that stopped.
  useHoldUpdateReload(result !== null)

  const clear = useCallback(() => {
    setDone(null)
    setStopped(null)
    setPartDone(null)
  }, [])

  const confirm = useCallback(async () => {
    if (!result || result.rows.length === 0) return
    const file = partDone ?? { ...result, saved: 0, maybe: 0 }
    const total = file.rows.length
    const run = async (): Promise<void> => {
      setOwn({ saved: file.saved, total })
      setStopped(null)
      await importNoted(key, file, actions.createTransactions, (saved) => setOwn({ saved, total }))
      const message = doneWords(file)
      clear()
      setDone({ words: message, skipped: result.errors, imported: total })
      setResult(null)
      showToast(message, 'success')
    }
    try {
      await whileImporting(key, run)
    } catch (error) {
      if (error instanceof ImportStopped) {
        const { imported: saved, maybe, key: stoppedKey } = error
        setResult({ ...result, rows: file.rows.slice(saved) })
        setPartDone({ ...file, saved, maybe, key: stoppedKey })
        setStopped(error.message)
        // What happened and what to do is on the page, where it stays; the toast only says that it stopped.
        showToast(saved === 0 ? 'Import stopped' : `Import stopped: ${saved} of ${total} imported`, 'error')
      } else {
        showToast(error instanceof Error ? error.message : 'Import failed', 'error')
      }
    } finally {
      setOwn(null)
    }
  }, [actions, clear, key, partDone, result, setResult, showToast])

  const going = own ?? running
  return {
    /** What the button says while an import goes on, in this section or in another tab; null when none does. */
    progress: going && `Importing… ${countOf(going.saved)} of ${countOf(going.total)}`,
    done,
    stopped,
    notes: own || stopped ? [] : notes,
    dismiss,
    confirm,
    clear,
  }
}
