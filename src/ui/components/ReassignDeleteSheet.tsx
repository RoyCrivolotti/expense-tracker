import { useState } from 'react'
import { ConfirmFrame } from './ConfirmSheet'
import formStyles from './TransactionForm.module.css'
import styles from './ConfirmSheet.module.css'
import { saveProblem } from '../saveProblem'

export interface ReassignOption {
  id: number
  name: string
}

export type ReassignTarget = { reassignToId: number } | { createName: string }

const CREATE_NEW = '__create__'

interface ReassignDeleteSheetProps {
  title: string
  message: string
  /** Other existing records the deleted one's data can move to. */
  options: ReassignOption[]
  /** Noun used in the "+ Create new <label>" option and the name field's placeholder. */
  createLabel: string
  onCancel: () => void
  onConfirm: (target: ReassignTarget) => Promise<void>
}

interface FieldsProps {
  options: ReassignOption[]
  createLabel: string
  selection: string
  setSelection: (selection: string) => void
  creatingNew: boolean
  newName: string
  setNewName: (name: string) => void
  err: string | null
}

function ReassignFields({
  options,
  createLabel,
  selection,
  setSelection,
  creatingNew,
  newName,
  setNewName,
  err,
}: FieldsProps) {
  return (
    <div className={styles.fields}>
      <label className={formStyles.field}>
        <span className={formStyles.label}>Move to</span>
        <select value={selection} onChange={(e) => setSelection(e.target.value)}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
          <option value={CREATE_NEW}>+ Create new {createLabel}</option>
        </select>
      </label>
      {creatingNew ? (
        <label className={formStyles.field}>
          <span className={formStyles.label}>New {createLabel} name</span>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={`e.g. Corrected ${createLabel} name`}
            autoComplete="off"
            autoFocus
          />
        </label>
      ) : null}
      {err && <p className={formStyles.error}>{err}</p>}
    </div>
  )
}

/** Destructive delete flow for a record in use: reassign to an existing one, or create a new one in place. */
export function ReassignDeleteSheet({
  title,
  message,
  options,
  createLabel,
  onCancel,
  onConfirm,
}: ReassignDeleteSheetProps) {
  const [selection, setSelection] = useState<string>(options[0] ? String(options[0].id) : CREATE_NEW)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const creatingNew = selection === CREATE_NEW
  const canConfirm = creatingNew ? newName.trim().length > 0 : true

  const submit = async () => {
    setBusy(true)
    setErr(null)
    try {
      await onConfirm(creatingNew ? { createName: newName.trim() } : { reassignToId: Number(selection) })
    } catch (e) {
      setErr(saveProblem(e, 'Could not delete'))
      setBusy(false)
    }
  }

  return (
    <ConfirmFrame onCancel={onCancel} labelledBy="reassign-title" describedBy="reassign-message">
      <h2 id="reassign-title" className={styles.title}>
        {title}
      </h2>
      <p id="reassign-message" className={styles.message}>
        {message}
      </p>
      <ReassignFields
        options={options}
        createLabel={createLabel}
        selection={selection}
        setSelection={setSelection}
        creatingNew={creatingNew}
        newName={newName}
        setNewName={setNewName}
        err={err}
      />
      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className={`${styles.confirm} ${styles.confirmDestructive}`}
          onClick={() => void submit()}
          disabled={busy || !canConfirm}
        >
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </ConfirmFrame>
  )
}
