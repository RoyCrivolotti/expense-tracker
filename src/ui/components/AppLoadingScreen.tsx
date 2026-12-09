import type { CSSProperties } from 'react'
import { Logo } from './Logo'
import styles from './AppLoadingScreen.module.css'
import { useLoadingScreenDelay } from './loadingScreenFade'

/**
 * What the app shows while it waits for its data or for access: the mark and the name on a
 * plain screen. It is there only for as long as the wait lasts, never for a set time, and the
 * mark stands still, so the opening in the header that follows is the one place it moves.
 * The mark waits a moment and fades in, on one timeline across the loading screens of a page
 * load (see `useLoadingScreenDelay`).
 */
export function AppLoadingScreen({ label = 'Loading' }: { label?: string }) {
  const delay = useLoadingScreenDelay()
  return (
    <div className={styles.wrap} role="status" aria-live="polite" aria-busy="true">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.brand} style={{ '--appear-delay': `${delay}ms` } as CSSProperties} aria-hidden>
        <Logo size={112} />
        <span className={styles.name}>Keel</span>
      </div>
    </div>
  )
}
