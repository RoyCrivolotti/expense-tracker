import styles from './AppLoadingScreen.module.css'
import { useLoadingWait } from './loadingWait'

/**
 * Where the app waits for its data or for access. It draws nothing of its own: it keeps the opening
 * screen (`OpeningScreen`) up for as long as it is mounted, so the person sees one screen, with the
 * mark, from the first frame until the app is there. A screen reader hears what is being waited for.
 */
export function AppLoadingScreen({ label = 'Loading' }: { label?: string }) {
  useLoadingWait()
  return (
    <div className={styles.wrap} role="status" aria-live="polite" aria-busy="true">
      <span className={styles.srOnly}>{label}</span>
    </div>
  )
}
