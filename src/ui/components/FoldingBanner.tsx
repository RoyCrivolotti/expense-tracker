import type { ReactNode } from 'react'
import { exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import styles from './OfflineBanner.module.css'

/**
 * A line at the head of every tab that says how the whole app stands, and any line of the sign-in screen. It takes its
 * height in and out of the page. `live` is false inside a live region that is there before it, which then says it once.
 * `centred` puts the words in the middle of the box, whatever icon is beside them.
 */
export function FoldingBanner({
  icon,
  live = true,
  centred = false,
  children,
}: {
  icon?: ReactNode
  live?: boolean
  centred?: boolean
  children: ReactNode
}) {
  const { leaving, exitMs } = useExit()
  return (
    <div
      className={leaving ? `${styles.fold} ${styles.folding}` : styles.fold}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
    >
      <div className={styles.foldInner}>
        <div
          className={centred ? `${styles.banner} ${styles.centred}` : styles.banner}
          {...(live ? { role: 'status', 'aria-live': 'polite' } : {})}
        >
          {icon ? (
            <span className={styles.iconWrap} aria-hidden>
              {icon}
            </span>
          ) : null}
          <div className={styles.text}>{children}</div>
        </div>
      </div>
    </div>
  )
}
