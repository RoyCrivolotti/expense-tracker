import { useEffect, useState, type ReactNode } from 'react'
import { EXIT_MS } from '../hooks/motion'
import { FoldingBanner } from './FoldingBanner'
import { PresenceValue } from './Presence'
import styles from './OfflineBanner.module.css'

/**
 * A line, or a line over a quieter second one, in the app's own notice box, for a live region that is there before it.
 * `unsaid` draws the same box at the same size with the words out of the page's text: no reader, search or copy finds them.
 */
export function Notice({
  lines: [title, sub],
  icon,
  unsaid = false,
}: {
  lines: readonly [string, string?]
  icon?: ReactNode
  unsaid?: boolean
}) {
  const said = (text: string) => (unsaid ? { 'data-unsaid': text } : { children: text })
  return (
    <FoldingBanner icon={icon} live={false} centred>
      <p className={styles.title} {...said(title)} />
      {sub === undefined ? null : (
        <>
          {' '}
          <p className={styles.sub} {...said(sub)} />
        </>
      )}
    </FoldingBanner>
  )
}

/**
 * `line` from just after the screen is there: a screen reader says what changes in a live region it knows, and not what
 * the region came with, as the line of a sign-in that has just come back would.
 */
function useSpoken(line: string | null): string | null {
  const [there, setThere] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setThere(true), 0)
    return () => clearTimeout(timer)
  }, [])
  return there ? line : null
}

/**
 * A line in a box that comes and goes as the app's banner does, and in a region that is there before it, so that a screen
 * reader says it. The region is as tall as the tallest of `room`, every line that can come, at any width and size of text,
 * since each is laid out in it unseen. So nothing under it moves when one comes, and a press lands where it was aimed.
 */
export function NoticeRoom({
  line,
  room,
  noticeOf,
}: {
  line: string | null
  room: readonly string[]
  /** How the box says a line: in one or two sentences, with an icon or without. */
  noticeOf: (line: string) => { lines: readonly [string, string?]; icon?: ReactNode }
}) {
  return (
    <div className={styles.room}>
      {room.map((words, i) => (
        <div key={i} className={styles.unseen} aria-hidden>
          <Notice {...noticeOf(words)} unsaid />
        </div>
      ))}
      <div role="status" aria-live="polite">
        <PresenceValue value={useSpoken(line)} exitMs={EXIT_MS.fold}>
          {(words) => <Notice {...noticeOf(words)} />}
        </PresenceValue>
      </div>
    </div>
  )
}
