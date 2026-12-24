import { useEffect, useRef, type ReactNode } from 'react'
import type { Deleted } from '#src/data/accountApi.ts'
import {
  APPLE_NOT_TOLD,
  DELETED_CANT_CHECK,
  DELETED_RENEWING,
  DELETED_SHORTCUT,
  DELETED_TEXT,
  DELETED_TITLE,
  DONE,
  MANAGE,
  PHOTOS_LEFT,
} from './deleteWords'
import { useManage } from './useManage'
import styles from './DeletedScreen.module.css'

/** What is gone, and then what is left for them to do, in the order they would do it. */
function linesOf(done: Extract<Deleted, { outcome: 'deleted' }> | null): ReactNode[] {
  if (done === null) return [DELETED_TEXT, DELETED_CANT_CHECK].map((line) => <p key={line}>{line}</p>)
  const lines: ReactNode[] = [<p key="gone">{DELETED_TEXT}</p>]
  if (done.photosLeft !== 0) lines.push(<p key="photos">{PHOTOS_LEFT}</p>)
  if (done.captureKey) lines.push(<p key="shortcut">{DELETED_SHORTCUT}</p>)
  if (!done.appleTold) lines.push(<p key="apple">{APPLE_NOT_TOLD}</p>)
  if (done.renewing.length > 0) {
    lines.push(
      <p key="renewing">
        <strong>{DELETED_RENEWING[0]}</strong> {DELETED_RENEWING[1]}
      </p>,
    )
  }
  return lines
}

/**
 * The screen after the account is deleted, on this device only: what is gone, and what is left for the person to do,
 * which only this answer knows. A reload loses it, and the sign-in screen then says the account was deleted. `done` is
 * null when the answer was lost and the check said they are gone: what renews is not known then.
 */
export function DeletedScreen({
  mark,
  done,
  onDone,
}: {
  /** The Keel mark, drawn by the gate (`SignInScreen`). */
  mark: ReactNode
  done: Extract<Deleted, { outcome: 'deleted' }> | null
  onDone: () => void
}) {
  const manage = useManage(() => undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const renews = done === null || done.renewing.length > 0
  return (
    <main className={styles.screen}>
      {mark}
      <h1 ref={heading} tabIndex={-1} className={styles.heading}>
        {DELETED_TITLE}
      </h1>
      <div className={styles.lines}>{linesOf(done)}</div>
      <div className={styles.buttons}>
        {renews ? (
          <button type="button" className={styles.primary} onClick={manage.open}>
            {MANAGE}
          </button>
        ) : null}
        <button type="button" className={renews ? styles.secondary : styles.primary} onClick={onDone}>
          {DONE}
        </button>
      </div>
    </main>
  )
}
