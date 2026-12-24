import type { ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import { Money } from '../components/Money'
import { Card } from '../components/primitives'
import styles from '../definitions/definitions.module.css'
import importStyles from './ImportDataSection.module.css'
import type { ImportNote } from './importNote'
import { aboutNote } from './importNoteWords'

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
/** An import under way or just done: its notes, the rows it found, and how it ended. */
export function ImportProgress({
  notes,
  result,
  progress,
  stopped,
  done,
  onDismiss,
  onConfirm,
}: {
  notes: ImportNote[]
  result: ParseExportResult | null
  progress: string | null
  stopped: string | null
  done: string | null
  onDismiss: (note: ImportNote) => void
  onConfirm: () => void
}) {
  return (
    <Card>
      <div className={importStyles.root}>
        {notes.map((note) => (
          <StoppedNote
            key={`${note.total} ${note.last}`}
            note={note}
            chosen={result}
            onDismiss={() => onDismiss(note)}
          />
        ))}
        {!result && progress && (
          <button type="button" className={styles.addBtn} disabled>
            {progress}
          </button>
        )}
        {result && <ImportResult result={result} progress={progress} stopped={stopped} onConfirm={onConfirm} />}
        {done && <p className={importStyles.done}>{done}</p>}
      </div>
    </Card>
  )
}
