import type { ParseExportError, ParseExportResult } from '#src/domain/data/parseExportCsv.ts'
import type { TxnType } from '#src/types.ts'
import { Money } from '../components/Money'
import { typeWord } from '../format'
import { Card } from '../components/primitives'
import styles from '../definitions/definitions.module.css'
import importStyles from './ImportDataSection.module.css'
import type { ImportNote } from './importNote'
import { aboutNote } from './importNoteWords'
import type { ImportDone } from './useImportRows'

const SHOWN = 4
const lines = (n: number): string => `${n} ${n === 1 ? 'line' : 'lines'}`
const more = (n: number): string => `${n} more ${n === 1 ? 'line' : 'lines'}`
const rows = (n: number): string => `${n} ${n === 1 ? 'row' : 'rows'}`

/**
 * Lines of the file that were skipped, the first few by name, and what to do about them. The import has never told a row
 * it already has from a new one, so importing the whole file again once it is fixed would add the rest a second time.
 */
function SkippedLines({ errors, imported, after }: { errors: ParseExportError[]; imported: number; after: boolean }) {
  const one = errors.length === 1
  const twice = `Importing the whole file again would add ${imported === 1 ? 'the other one' : `the other ${imported}`} twice.`
  const advice = after
    ? `Fix ${one ? 'that line and import only it' : 'those lines and import only them'}. ${twice}`
    : `Fix the file first, or import now and then import only ${one ? 'that line' : 'those lines'}. ${twice}`
  return (
    <>
      <ul className={importStyles.errors}>
        {errors.slice(0, SHOWN).map((err) => (
          <li key={err.line}>
            Line {err.line}: {err.message}
          </li>
        ))}
        {errors.length > SHOWN && <li>And {more(errors.length - SHOWN)}</li>}
      </ul>
      {imported > 0 && <p className={importStyles.advice}>{advice}</p>}
    </>
  )
}

function Done({ done: { words, skipped, imported } }: { done: ImportDone }) {
  if (skipped.length === 0) return <p className={importStyles.done}>{words}</p>
  return (
    <>
      <p className={importStyles.done}>{words}.</p>
      <p className={importStyles.summary}>Skipped {lines(skipped.length)}:</p>
      <SkippedLines errors={skipped} imported={imported} after />
    </>
  )
}

/** A refund or an investment is in the text colour, like spending, so the preview says which it is. */
function KindWord({ type, amountCents }: { type: TxnType; amountCents: number }) {
  const word = typeWord(type, amountCents)
  return word === null ? null : <span className={importStyles.kind}>{word}</span>
}

function PreviewTable({ result }: { result: ParseExportResult }) {
  if (result.rows.length === 0) return null
  return (
    <div className={importStyles.previewWrap}>
      {/* The roles keep it a table to a screen reader where a narrow card lays its rows out as a grid. */}
      <table className={importStyles.preview} role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader">Date</th>
            <th role="columnheader">Description</th>
            <th role="columnheader">Amount</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {result.rows.slice(0, 8).map((row) => (
            <tr key={row.line} role="row">
              <td role="cell">{row.input.date}</td>
              <td role="cell">{row.input.description || '—'}</td>
              <td role="cell">
                <Money cents={row.input.amountCents} type={row.input.type} />
                <KindWord type={row.input.type} amountCents={row.input.amountCents} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length > 8 && (
        <p className={importStyles.more}>
          + {result.rows.length - 8} more {result.rows.length === 9 ? 'row' : 'rows'}
        </p>
      )}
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
        {rows(result.rows.length)} ready
        {result.errors.length > 0 ? ` · ${result.errors.length} skipped` : ''}
      </p>
      {stopped && (
        <p className={importStyles.stopped} role="alert">
          {stopped}
        </p>
      )}
      {result.errors.length > 0 && <SkippedLines errors={result.errors} imported={result.rows.length} after={false} />}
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
  done: ImportDone | null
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
        {done && <Done done={done} />}
      </div>
    </Card>
  )
}
