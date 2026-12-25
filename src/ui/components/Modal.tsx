import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { BackIcon, CloseIcon } from '../icons'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useVisualViewportRect } from '../hooks/useVisualViewportRect'
import { useFocusTrap, useTrapOverAll } from '../hooks/useFocusTrap'
import { useExit } from '../hooks/usePresence'
import { EASE_THROWN, useSheetExit, type SheetRelease } from '../hooks/useSheetExit'
import { sheetGrabProps, useSwipeDismiss } from '../hooks/useSwipeDismiss'
import { useFieldReveal } from '../hooks/useFieldReveal'
import styles from './Modal.module.css'

/** The scrim at rest. Thins towards nothing as the sheet is dragged away. */
const SCRIM_ALPHA = 0.5

interface ModalProps {
  title: string
  subtitle?: string | undefined
  onClose: () => void
  onBack?: (() => void) | undefined
  children: ReactNode
  /** True while a nested dialog (e.g. a `ConfirmSheet`) is open on top of this modal — see `useFocusTrap`. */
  trapPaused?: boolean
  /**
   * With a phone keyboard up, keep the header at the top of the sheet and the field being typed in just below it
   * (see `useFieldReveal`). On for every sheet, so a new one cannot lose its Close under the keyboard; off only for a
   * sheet that places its fields itself.
   */
  revealFields?: boolean
  /** Controls drawn in the header between the title and the close cross. */
  headerExtra?: ReactNode
  /** Opened by something that does not own the sheets that may be under it (see `useTrapOverAll`). */
  overAll?: boolean
  /** False for a sheet that only says a part did not load: nothing in it can be lost (see `updateReloadHold`). */
  holdsReload?: boolean | undefined
}

/**
 * The scrim and, once the sheet is leaving, how it leaves. `--exit-ms` is what `Presence`
 * holds the sheet in the DOM for, so the CSS animation and the mount cannot disagree.
 */
function overlayVars(
  progress: number,
  exit: { release: SheetRelease | null; ms: number } | null,
): CSSProperties {
  if (!exit) return { '--scrim': String(SCRIM_ALPHA * (1 - progress)) } as CSSProperties
  const { release } = exit
  return {
    // Frozen where the finger let go. By now `progress` is back at zero, and reading it
    // would flash the scrim to full darkness for the first frame of the exit.
    '--scrim': String(SCRIM_ALPHA * (1 - (release?.progress ?? 0))),
    '--exit-ms': `${release?.ms ?? exit.ms}ms`,
    '--sheet-from': `${release?.fromPx ?? 0}px`,
    ...(release ? { '--exit-ease': EASE_THROWN } : {}),
  } as CSSProperties
}

/**
 * The header's height, as `--sheet-header-height` on the sheet, for a line that sticks just under it while a keyboard
 * is up (the review view's summary of the bank's message). Only a sheet whose header sticks needs it.
 */
function useHeaderHeight(
  sheetRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const sheet = sheetRef.current
    const header = sheet?.querySelector<HTMLElement>('[data-sheet-header]')
    if (!enabled || !sheet || !header || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => {
      sheet.style.setProperty('--sheet-header-height', `${header.getBoundingClientRect().height}px`)
    })
    observer.observe(header, { box: 'border-box' })
    return () => observer.disconnect()
  }, [sheetRef, enabled])
}

function bandPosition(viewport: { top: number; height: number } | null): CSSProperties | undefined {
  return viewport ? { top: viewport.top, height: viewport.height } : undefined
}

/** The sheet's classes: its size while a keyboard is up, and whether a finger or an exit is moving it. */
function sheetClassName(
  revealFields: boolean,
  dragging: boolean,
  leaving: boolean,
): string {
  const classes = [styles.sheet]
  if (revealFields) classes.push(styles.sheetTall)
  if (dragging) classes.push(styles.sheetDragging)
  if (leaving) classes.push(styles.sheetClosing)
  return classes.join(' ')
}

function SheetHeader({
  title,
  subtitle,
  onBack,
  onClose,
  headingRef,
  extra,
}: {
  title: string
  subtitle?: string | undefined
  onBack?: (() => void) | undefined
  onClose: () => void
  headingRef: RefObject<HTMLHeadingElement | null>
  extra: ReactNode
}) {
  return (
    <header className={styles.header} data-sheet-header {...sheetGrabProps}>
      {onBack && (
        <button type="button" onClick={onBack} aria-label="Back" className={`${styles.back} tapActive`}>
          <BackIcon />
        </button>
      )}
      <div className={styles.titleBlock}>
        <h2 ref={headingRef} tabIndex={-1}>
          {title}
        </h2>
        {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
      </div>
      {extra}
      <button type="button" onClick={onClose} aria-label="Close" className={`${styles.close} tapActive`}>
        <CloseIcon />
      </button>
    </header>
  )
}

export function Modal({
  title,
  subtitle,
  onClose,
  onBack,
  children,
  trapPaused = false,
  revealFields = true,
  headerExtra,
  overAll = false,
  holdsReload,
}: ModalProps) {
  // Told by the owner's `Presence` that it has let go, whichever way it did: the Close
  // button, a swipe, Save, or anything else that clears the state this modal hangs on.
  const { leaving, exitMs } = useExit()
  // Held only while the sheet is interactive. A leaving sheet is inert and the page
  // behind is being revealed, so it gets its scroll back at the first frame of the
  // exit rather than after the last one.
  useBodyScrollLock(!leaving)
  // Follows the visible slice rather than the layout viewport, so an iOS
  // keyboard panning the screen cannot slide the sheet under the status bar.
  // Frozen once leaving: an exiting sheet is a snapshot animating away, and a
  // viewport change (the keyboard going, say) must not re-position it mid-exit.
  const viewport = useVisualViewportRect(leaving)
  const sheetRef = useRef<HTMLDivElement>(null)
  const { release, requestClose } = useSheetExit(sheetRef, onClose, leaving)
  useTrapOverAll(sheetRef, overAll && !leaving)
  useFocusTrap(sheetRef, requestClose, trapPaused || leaving, holdsReload)
  const { offset, isDragging, progress } = useSwipeDismiss(sheetRef, requestClose, !trapPaused && !leaving)
  // Before useFieldReveal: its observer of the header must find the line under it already moved by the new height.
  useHeaderHeight(sheetRef, revealFields)
  useFieldReveal(sheetRef, revealFields && !leaving)

  const headingRef = useRef<HTMLHeadingElement>(null)
  // Skip the first run: useFocusTrap already sends initial focus to the first
  // focusable control on open, which is a better landing spot than the heading.
  // A later `title` change (e.g. a multi-step wizard advancing) has no other
  // focus-moving mechanism though, so screen reader users get no indication a
  // new step/screen loaded — move focus to the (now-updated) heading then.
  const skipNextTitleFocus = useRef(true)
  useEffect(() => {
    if (skipNextTitleFocus.current) {
      skipNextTitleFocus.current = false
      return
    }
    headingRef.current?.focus()
  }, [title])

  return (
    <div
      className={leaving ? `${styles.overlay} ${styles.overlayClosing}` : styles.overlay}
      style={overlayVars(progress, leaving ? { release, ms: exitMs } : null)}
      // Nothing inside a sheet that is on its way out should still take a tap or a
      // keystroke: a second Enter in a form that just saved would save it again.
      inert={leaving}
      onClick={() => requestClose()}
      role="presentation"
    >
      {/* The scrim covers the whole screen; only this band tracks the visible
          slice, so nothing behind the modal can show through above the sheet. */}
      <div className={styles.band} style={bandPosition(viewport)}>
        <div
          ref={sheetRef}
          className={sheetClassName(revealFields, isDragging, leaving)}
          style={!leaving && offset > 0 ? { transform: `translateY(${offset}px)` } : undefined}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles.handle} aria-hidden {...sheetGrabProps} />
          <SheetHeader
            title={title}
            subtitle={subtitle}
            onBack={onBack}
            onClose={() => requestClose()}
            headingRef={headingRef}
            extra={headerExtra}
          />
          <div className={styles.body}>{children}</div>
        </div>
      </div>
    </div>
  )
}
