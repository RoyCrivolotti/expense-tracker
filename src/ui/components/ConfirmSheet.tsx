import { useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useFocusTrap, useTrapOverAll } from '../hooks/useFocusTrap'
import { exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import { useSolidLayer } from '../hooks/useSolidLayer'
import { bandPosition, useVisualViewportRect } from '../hooks/useVisualViewportRect'
import styles from './ConfirmSheet.module.css'

interface ConfirmFrameProps {
  onCancel: () => void
  labelledBy: string
  describedBy: string
  /** Opened by something that does not own the sheets that may be under it (see `useTrapOverAll`). */
  overAll?: boolean
  /** For a question of several lines: its buttons go one under the other where larger text leaves them no room. */
  long?: boolean
  /**
   * With `long`: only what is between the first child, the title, and the last scrolls. The last stays at the foot of the
   * sheet, so its buttons are never over what scrolls.
   */
  split?: boolean
  children: ReactNode
}

/**
 * The overlay, the sheet and the way they arrive and leave, shared by every dialog that
 * asks a question before doing something.
 *
 * Rendered into the body rather than in place. These are opened from inside a `Modal`, and
 * when that modal is closed by the very answer given here (Discard), its sheet slides
 * away: a transformed ancestor becomes the containing block of everything `position:
 * fixed` inside it, so an inline overlay would shrink to the sliding sheet and be clipped
 * by it halfway through leaving.
 */
export function ConfirmFrame({
  onCancel,
  labelledBy,
  describedBy,
  long = false,
  split = false,
  overAll = false,
  children,
}: ConfirmFrameProps) {
  const { leaving, exitMs } = useExit()
  // Released as the exit starts, not at unmount — see the same call in Modal. The lock
  // is reference-counted, so a confirm leaving over a modal that stays put changes nothing.
  useBodyScrollLock(!leaving)
  const sheetRef = useRef<HTMLDivElement>(null)
  const layerRef = useSolidLayer<HTMLDivElement>(leaving)
  const viewport = useVisualViewportRect(leaving)
  useTrapOverAll(sheetRef, overAll && !leaving)
  useFocusTrap(sheetRef, onCancel, leaving)

  const overlay = [styles.overlay, long ? styles.long : '', long && split ? styles.split : ''].filter(Boolean).join(' ')
  return createPortal(
    <div
      ref={layerRef}
      className={leaving ? `${overlay} ${styles.overlayClosing}` : overlay}
      style={exitVars(leaving, exitMs)}
      onClick={leaving ? undefined : onCancel}
      role="presentation"
    >
      <div className={styles.band} style={bandPosition(viewport)}>
        <div
          ref={sheetRef}
          className={leaving ? `${styles.sheet} ${styles.sheetClosing}` : styles.sheet}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          // Answered already. A second tap on the same button should not answer it twice.
          inert={leaving}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

interface ConfirmSheetProps {
  title: string
  /** A single sentence, or a short list of lines rendered as bullet points. */
  message: string | string[]
  /** Small muted note shown below the message, e.g. a caveat that applies regardless of content. */
  footnote?: string
  confirmLabel: string
  /** What the safe answer is called; "Cancel" unless the question reads better with another word. */
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmSheet({
  title,
  message,
  footnote,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmSheetProps) {
  return (
    <ConfirmFrame
      onCancel={onCancel}
      labelledBy="confirm-title"
      describedBy={footnote ? 'confirm-message confirm-footnote' : 'confirm-message'}
    >
      <h2 id="confirm-title" className={styles.title}>
        {title}
      </h2>
      {Array.isArray(message) ? (
        <ul id="confirm-message" className={styles.messageList}>
          {message.map((line, index) => (
            // Index key: lines can repeat verbatim, and the list order never changes.
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : (
        <p id="confirm-message" className={styles.message}>
          {message}
        </p>
      )}
      {footnote ? (
        <p id="confirm-footnote" className={styles.footnote}>
          {footnote}
        </p>
      ) : null}
      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`${styles.confirm}${destructive ? ` ${styles.confirmDestructive}` : ''}`}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </ConfirmFrame>
  )
}
