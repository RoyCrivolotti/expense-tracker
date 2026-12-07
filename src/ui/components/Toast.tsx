import { EXIT_MS, exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import { HeldToasts, type HeldToast } from './HeldToasts'
import { PresenceValue } from './Presence'
import { useToastShortcut } from './useToastShortcut'
import styles from './Toast.module.css'

/** `warning` is a notice about the app itself, in the warm yellow of the offline banner. */
export type ToastTone = 'info' | 'success' | 'error' | 'warning'

/** A key held with Alt that does what a toast's button does, for whoever is not holding a finger over it. */
export interface ToastShortcut {
  /** `KeyboardEvent.code`, not `key`: Option+Z types a different letter on a Mac. */
  code: string
  /** How it is written to a person, e.g. "Alt+Z". */
  label: string
}

/** A button in the toast that takes back what the message says was done. */
export interface ToastAction {
  label: string
  onAction: () => void
  /** The same thing from the keyboard, without moving focus. Held for as long as the toast is up. */
  shortcut?: ToastShortcut | undefined
}

export interface ToastItem {
  id: number
  message: string
  tone: ToastTone
  action?: ToastAction | undefined
}

/** Presentational snackbar, above the held ones. State and auto-dismiss live in ToastProvider. */
export function ToastViewport({
  toast,
  held = [],
  onDismiss,
}: {
  toast: ToastItem | null
  held?: readonly HeldToast[]
  onDismiss: () => void
}) {
  return (
    <div className={styles.viewport}>
      {/* Held for its exit, so the message fades out with its words still in it instead of vanishing in the middle of
          being read. */}
      <PresenceValue value={toast} exitMs={EXIT_MS.fade}>
        {(shown) => <ToastBubble toast={shown} onDismiss={onDismiss} />}
      </PresenceValue>
      <HeldToasts toasts={held} />
    </div>
  )
}

function ToastBubble({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const { leaving, exitMs } = useExit()
  useToastShortcut(toast.action, !leaving, onDismiss)
  return (
    <div className={styles.passing} role="status" aria-live="polite">
      <div
        key={toast.id}
        className={`${styles.toast} ${styles[toast.tone]}${toast.action ? ` ${styles.withAction}` : ''}${leaving ? ` ${styles.leaving}` : ''}`}
        style={exitVars(leaving, exitMs)}
        onClick={onDismiss}
        role="presentation"
      >
        {toast.message}
        {toast.action?.shortcut ? (
          <span className={styles.srOnly}>
            . Press {toast.action.shortcut.label} to {toast.action.label.toLowerCase()}.
          </span>
        ) : null}
        {toast.action ? (
          <button
            type="button"
            className={styles.action}
            onClick={(event) => {
              // The tap is the action, which then takes the toast with it.
              event.stopPropagation()
              toast.action?.onAction()
              onDismiss()
            }}
          >
            {toast.action.label}
          </button>
        ) : null}
        {toast.action?.shortcut ? (
          <kbd className={styles.shortcut} aria-hidden="true">
            {toast.action.shortcut.label}
          </kbd>
        ) : null}
      </div>
    </div>
  )
}
