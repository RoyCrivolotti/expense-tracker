import type { ReactNode } from 'react'
import { CANT_REACH, TRY_AGAIN } from '#src/boot/startMessages.ts'
import type { Retry } from '../hooks/useReload'
import { Modal } from './Modal'
import appStyles from '../ExpensesApp.module.css'
import styles from './ChunkFallbacks.module.css'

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

export function RetryButton({
  retry,
  children,
  className = appStyles.retryButton,
}: {
  retry: Retry
  children: ReactNode
  className?: string | undefined
}) {
  return (
    <button
      type="button"
      className={`${className} ${retry.busy ? styles.busy : ''}`}
      aria-disabled={retry.busy}
      onClick={retry.press}
    >
      {children}
    </button>
  )
}

/**
 * A tab whose file could not be fetched: a dropped connection on a first visit, or a page left open across a deploy
 * asking for a file the new build no longer has.
 */
export function ScreenUnavailable({ retry }: { retry: Retry }) {
  return (
    <div className={styles.unavailable} role="alert">
      <h2 className={appStyles.errorTitle}>Couldn&apos;t load this screen</h2>
      <p>Check your connection, then reload or reopen the app.</p>
      <RetryButton retry={retry}>Reload</RetryButton>
    </div>
  )
}

/** Something that opens over the page could not be fetched: the form, the setup box. It closes like what it stands for. */
export function SheetUnavailable({ title, retry, onClose }: { title: string; retry: Retry; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} holdsReload={false}>
      <div className={`${styles.unavailable} ${styles.inSheet}`} role="alert">
        <p>Check your connection, then reload or reopen the app.</p>
        <RetryButton retry={retry}>Reload</RetryButton>
      </div>
    </Modal>
  )
}

/** One card of a page could not be fetched. */
export function CardUnavailable({ retry }: { retry: Retry }) {
  return (
    <div className={`${styles.unavailable} ${styles.inCard}`} role="alert">
      <p>{CANT_REACH}</p>
      <RetryButton retry={retry}>{TRY_AGAIN}</RetryButton>
    </div>
  )
}

/** Nothing of the app can be shown: the sign-in did not load, or the app itself broke. */
export function AppUnavailable({ message = CANT_REACH, retry }: { message?: string; retry: Retry }) {
  return (
    <div className={appStyles.center} role="alert">
      <p className={styles.whole}>{message}</p>
      <RetryButton retry={retry}>{TRY_AGAIN}</RetryButton>
    </div>
  )
}
