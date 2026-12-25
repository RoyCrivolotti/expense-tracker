import { useRef, type ReactNode, type RefObject } from 'react'
import { EXIT_MS } from '../hooks/motion'
import { usePublishHeight } from '../hooks/usePublishHeight'
import { useExit } from '../hooks/usePresence'
import { Folds } from './Folds'
import { Presence } from './Presence'
import type { ToastAction, ToastTone } from './Toast'
import { useToastShortcut } from './useToastShortcut'
import styles from './Toast.module.css'

/** Between a held toast and what floats above it (`ToastOptions.roomAs`). */
const ROOM_GAP = '0.5rem'

/** A toast that stays up until its caller takes it down. */
export interface HeldToast {
  /** Its caller's name for it. */
  heldAs: string
  message: string
  tone: ToastTone
  action?: ToastAction | undefined
  /** Hidden while a sheet is open (`ToastOptions.underSheets`). */
  underSheets?: boolean
  /** Before the words (`ToastOptions.icon`). */
  icon?: ReactNode
  /** Where its height is published (`ToastOptions.roomAs`). */
  roomAs?: `--${string}` | undefined
}

function bubbleClass(
  toast: HeldToast,
  newest: boolean,
): string {
  const base = `${styles.toast} ${styles[toast.tone]} ${styles.withAction} ${styles.held}`
  return `${base} ${newest ? '' : styles.slim} ${toast.underSheets ? styles.underSheets : ''}`
}

/**
 * Publishes the bubble's height where it asks (`roomAs`), and lets go of it as it starts to leave, so the page settles
 * back while it fades.
 */
function useRoom(
  ref: RefObject<HTMLDivElement | null>,
  roomAs: `--${string}` | undefined,
  leaving: boolean,
): void {
  usePublishHeight(ref, roomAs ?? '--exp-held-unused', roomAs !== undefined && !leaving, ROOM_GAP)
}

/**
 * Only the newest is shown in full, and only it answers the shortcut, so pressing that again takes back the one before.
 * An older one shows its first line; the rest is still there for a screen reader.
 */
function HeldBubble({ toast, newest }: { toast: HeldToast; newest: boolean }) {
  const { leaving } = useExit()
  const { action, message, icon, roomAs } = toast
  const ref = useRef<HTMLDivElement>(null)
  useRoom(ref, roomAs, leaving)
  const shortcut = newest ? action?.shortcut : undefined
  useToastShortcut(action, newest && !leaving)
  const [first = '', ...rest] = message.split('\n')
  return (
    <div ref={ref} className={bubbleClass(toast, newest)} role="status" aria-live="polite" data-held-notice={roomAs}>
      {icon ? (
        <span className={styles.icon} aria-hidden>
          {icon}
        </span>
      ) : null}
      <div className={styles.words}>
        <div className={styles.lines}>
          <div className={styles.first}>{first}</div>
          {rest.length > 0 ? <div className={styles.rest}>{rest.join('\n')}</div> : null}
        </div>
      </div>
      {shortcut && action ? (
        <span className={styles.srOnly}>
          . Press {shortcut.label} to {action.label.toLowerCase()}.
        </span>
      ) : null}
      {action ? (
        <button
          type="button"
          className={styles.action}
          aria-label={`${action.label}: ${first}`}
          onClick={action.onAction}
        >
          {action.label}
        </button>
      ) : null}
      {action?.shortcut ? (
        // An older one keeps its room, so its words do not wrap anew as it shrinks.
        <kbd className={styles.shortcut} aria-hidden="true">
          {action.shortcut.label}
        </kbd>
      ) : null}
    </div>
  )
}

/** The held toasts, the newest at the bottom. One that arrives pushes the others up. */
export function HeldToasts({ toasts }: { toasts: readonly HeldToast[] }) {
  const items = toasts.map((toast, i) => ({
    key: toast.heldAs,
    className: styles.heldFold,
    node: <HeldBubble toast={toast} newest={i === toasts.length - 1} />,
  }))
  return (
    <Presence show={toasts.length > 0} exitMs={EXIT_MS.fold}>
      <div className={styles.stack}>
        <Folds items={items} arriving />
      </div>
    </Presence>
  )
}
