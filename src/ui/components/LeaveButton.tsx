import styles from './TransactionForm.module.css'

/** The words above the buttons push them down, and on a short screen off the end of the sheet. */
const showButtons = (button: HTMLButtonElement | null) => button?.parentElement?.scrollIntoView?.({ block: 'nearest' })

/** The way out beside "Try again", while what was sent has had no answer. It brings its row of buttons into view. */
export function LeaveButton({ off, onLeave }: { off: boolean; onLeave: (() => void) | undefined }) {
  return (
    <button type="button" ref={showButtons} className={styles.secondary} disabled={off} onClick={onLeave}>
      Leave
    </button>
  )
}
