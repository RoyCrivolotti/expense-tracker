import { Modal } from './Modal'
import appStyles from '../ExpensesApp.module.css'
import styles from './ChunkFallbacks.module.css'

const reload = () => window.location.reload()

/**
 * Stands in while a screen's file is on its way, which after the first visit it never is: the file comes from the
 * service worker's cache before anyone can press. On a slow first visit the words appear after a moment, so a press is
 * not taken for one that did nothing. `overlay` floats them over the page, for the form, which has no pane of its own.
 */
export function ChunkLoading({ label, overlay = false }: { label: string; overlay?: boolean }) {
  return (
    <p role="status" className={overlay ? `${styles.loading} ${styles.overlay}` : styles.loading}>
      {label}
    </p>
  )
}

function ReloadButton() {
  return (
    <button type="button" className={appStyles.retryButton} onClick={reload}>
      Reload
    </button>
  )
}

/**
 * A tab whose file could not be fetched: a dropped connection on a first visit, or a page left open across a deploy
 * asking for a file the new build no longer has. A browser remembers a failed import for as long as the page is open,
 * so opening the tab again cannot help. A reload fetches the current build and asks for the screen's file afresh; when
 * what failed was a smaller file the screen imports, WebKit can keep that failure until the app is reopened, so the
 * sentence names both.
 */
export function ScreenUnavailable() {
  return (
    <div className={styles.unavailable} role="alert">
      <h2 className={appStyles.errorTitle}>Couldn&apos;t load this screen</h2>
      <p>Check your connection, then reload or reopen the app.</p>
      <ReloadButton />
    </div>
  )
}

/** The form's file could not be fetched. As for a tab, a reload or reopening the app fetches it again. */
export function FormUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Couldn't load the form" onClose={onClose}>
      <div className={`${styles.unavailable} ${styles.inSheet}`} role="alert">
        <p>Check your connection, then reload or reopen the app.</p>
        <ReloadButton />
      </div>
    </Modal>
  )
}
