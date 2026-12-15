import type { ReactNode } from 'react'
import { exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import styles from './OfflineBanner.module.css'

/** A line at the head of every tab that says how the whole app stands. It takes its height in and out of the page. */
export function FoldingBanner({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  const { leaving, exitMs } = useExit()
  return (
    <div
      className={leaving ? `${styles.fold} ${styles.folding}` : styles.fold}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
    >
      <div className={styles.foldInner}>
        <div className={styles.banner} role="status" aria-live="polite">
          <span className={styles.iconWrap} aria-hidden>
            {icon}
          </span>
          <div className={styles.text}>{children}</div>
        </div>
      </div>
    </div>
  )
}
