import { useEffect, useState } from 'react'
import { Notice } from '../components/Notice'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { OfflineCloudIcon } from '../icons'
import { OFFLINE, OFFLINE_SENTENCES, linesThatCanCome } from './signInWords'
import styles from './SignInScreen.module.css'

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

/** `words` as the box says them: that there is no network in two sentences, with its icon. */
const noticeOf = (words: string) =>
  words === OFFLINE ? { lines: OFFLINE_SENTENCES, icon: <OfflineCloudIcon /> } : { lines: [words] as const, icon: null }

/**
 * The line, in a box that comes and goes as the app's banner does, and in a region that is there before it, so that a
 * screen reader says it.
 *
 * Its room is as tall as the tallest line that can come, at any width and size of text, since every one of them is laid out
 * in it unseen. So the buttons never move: each opens its own account, and a second tap must not land on the other one.
 */
export function SignInLine({
  line,
  first,
  reasons,
}: {
  line: string | null
  /** The line it opens with after a sign-in that came back, which may be one that cannot come later. */
  first: string | null
  /** Whether it can say why the person is here. */
  reasons: boolean
}) {
  const room = first === null ? linesThatCanCome(reasons) : [...linesThatCanCome(reasons), first]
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
