import { useCallback, useRef, useState } from 'react'
import type { ExpenseModel } from '../useExpenseData'
import type { ExpenseActions } from '../actions'
import { buildImportCsvTemplate, describeExportCsvColumns, EXPORT_CSV_TYPES } from '#src/domain/data/exportCsvFormat.ts'
import { parseExportCsv, type ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import { Money } from '../components/Money'
import styles from '../definitions/definitions.module.css'
import importStyles from './ImportDataSection.module.css'
import type { ImportNote } from './importNote'
import { aboutNote } from './importNoteWords'
import { useImportRows } from './useImportRows'

interface ImportDataSectionProps {
  model: ExpenseModel
  actions: ExpenseActions
}

function PreviewTable({ result }: { result: ParseExportResult }) {
  if (result.rows.length === 0) return null
  return (
    <div className={importStyles.previewWrap}>
      <table className={importStyles.preview}>
        <thead>
          <tr>
            <th>Date</th>
            <th>Description</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {result.rows.slice(0, 8).map((row) => (
            <tr key={row.line}>
              <td>{row.input.date}</td>
              <td>{row.input.description || '—'}</td>
              <td>
                <Money cents={row.input.amountCents} type={row.input.type} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length > 8 && <p className={importStyles.more}>+ {result.rows.length - 8} more rows</p>}
    </div>
  )
}

function downloadTemplateCsv(): void {
  const blob = new Blob([buildImportCsvTemplate()], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'expenses-import-template.csv'
  a.click()
  URL.revokeObjectURL(url)
}

function ImportResult({
  result,
  progress,
  stopped,
  onConfirm,
}: {
  result: ParseExportResult
  progress: string | null
  stopped: string | null
  onConfirm: () => void
}) {
  return (
    <>
      <p className={importStyles.summary}>
        {result.rows.length} rows ready
        {result.errors.length > 0 ? ` · ${result.errors.length} skipped` : ''}
      </p>
      {stopped && (
        <p className={importStyles.stopped} role="alert">
          {stopped}
        </p>
      )}
      {result.errors.length > 0 && (
        <ul className={importStyles.errors}>
          {result.errors.slice(0, 4).map((err) => (
            <li key={err.line}>
              Line {err.line}: {err.message}
            </li>
          ))}
        </ul>
      )}
      <PreviewTable result={result} />
      <button
        type="button"
        className={styles.addBtn}
        disabled={progress !== null || result.rows.length === 0}
        onClick={onConfirm}
      >
        {progress ?? 'Confirm import'}
      </button>
    </>
  )
}

function StoppedNote({
  note,
  chosen,
  onDismiss,
}: {
  note: ImportNote
  chosen: ParseExportResult | null
  onDismiss: () => void
}) {
  const { words, safe } = aboutNote(note, chosen)
  return (
    <div className={importStyles.note}>
      <p className={safe ? importStyles.summary : importStyles.stopped}>{words}</p>
      <button type="button" className={styles.addBtn} onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  )
}

export function ImportDataSection({ model, actions }: ImportDataSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ParseExportResult | null>(null)
  const { progress, done, stopped, notes, dismiss, confirm, clear } = useImportRows(actions, result, setResult)

  const onFile = useCallback(
    async (file: File) => {
      clear()
      const text = await file.text()
      setResult(parseExportCsv(text, model.dataset))
    },
    [clear, model.dataset],
  )

  const types = EXPORT_CSV_TYPES.join(', ')

  return (
    <div className={importStyles.root}>
      <p className={importStyles.guide}>
        Set up your categories and accounts first: the file must use their names. CSV must match the export format
        exactly. Columns: {describeExportCsvColumns()}. <code>type</code> is one of {types}. <code>amount_cents</code>{' '}
        is integer cents, positive except on an <code>investment</code> row, where a negative amount is a withdrawal.
        Easiest path: export from Settings first, edit, then re-import.
      </p>
      <div className={importStyles.actions}>
        <button
          type="button"
          className={styles.addBtn}
          disabled={progress !== null}
          onClick={() => inputRef.current?.click()}
        >
          Choose CSV file
        </button>
        <button type="button" className={styles.addBtn} onClick={downloadTemplateCsv}>
          Download template
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        className={importStyles.fileInput}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void onFile(file)
          e.target.value = ''
        }}
      />
      {notes.map((note) => (
        <StoppedNote key={`${note.total} ${note.last}`} note={note} chosen={result} onDismiss={() => dismiss(note)} />
      ))}
      {!result && progress && (
        <button type="button" className={styles.addBtn} disabled>
          {progress}
        </button>
      )}
      {result && (
        <ImportResult result={result} progress={progress} stopped={stopped} onConfirm={() => void confirm()} />
      )}

      {done && <p className={importStyles.done}>{done}</p>}
    </div>
  )
}
