import type { Transaction } from '#src/types.ts'
import { endDoubleTap } from '../capture/doubleTap'
import { LeaveButton } from './LeaveButton'
import { saveLabel } from './transactionSaveLabel'
import styles from './TransactionForm.module.css'

interface SaveButtonsProps {
  view: 'fields' | 'installment'
  /** Set when this form is one of a queue of captured payments. */
  queue: { left: number; onSkip: () => void } | undefined
  busy: boolean
  uploading: { done: number; total: number } | null
  editing: Transaction | null
  retrying: boolean
  /** Set while the row is being deleted: the buttons are off, but nothing is being saved. */
  deleting?: boolean
  /** What was sent got no answer: it can be sent again, or left. */
  unanswered?: boolean
  onLeaveUnanswered?: (() => void) | undefined
}

/** The form's save button, and "Don't add" beside it when the payment came from a queue of captured ones. */
export function SaveButtons(props: SaveButtonsProps) {
  const { view, queue, busy, uploading, editing, retrying, deleting = false, unanswered = false } = props
  const off = busy || deleting
  return (
    <>
      {view === 'fields' && queue && (
        <button type="button" className={styles.secondary} disabled={off} onClick={queue.onSkip}>
          Don&apos;t add
        </button>
      )}
      {unanswered && !queue && <LeaveButton off={off} onLeave={props.onLeaveUnanswered} />}
      {/* A save brings the next captured payment up under the finger, with its own save button in the same place. */}
      <button
        type="submit"
        className={`${styles.save} tapActive`}
        disabled={off}
        onClick={queue ? endDoubleTap : undefined}
      >
        {saveLabel({ busy, uploading, editing, retrying, unanswered, queueLeft: queue?.left })}
      </button>
    </>
  )
}
