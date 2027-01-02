import { useId, type ReactNode, type Ref } from 'react'
import styles from './CaptureSetupSetting.module.css'

/** The row that opens and closes the steps, with how far the person has got on the right, and the steps under it. */
export function StepsFold({
  open,
  onToggle,
  toggle,
  progress,
  children,
}: {
  open: boolean
  onToggle: () => void
  toggle?: Ref<HTMLButtonElement>
  progress?: string
  children: ReactNode
}) {
  const foldId = useId()
  return (
    <div>
      <button
        ref={toggle}
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={foldId}
        onClick={onToggle}
      >
        <span>{open ? 'Hide the steps' : 'Show the steps'}</span>
        {progress ? <span className={styles.toggleCount}>{progress}</span> : null}
      </button>
      {/* Kept in the DOM so it can fold; `inert` keeps touch, focus and screen readers out of what is out of sight. */}
      <div id={foldId} className={open ? styles.fold : `${styles.fold} ${styles.folded}`} inert={!open}>
        <div className={styles.foldInner}>{children}</div>
      </div>
    </div>
  )
}
