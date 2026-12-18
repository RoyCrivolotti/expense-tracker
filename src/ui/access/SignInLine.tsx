import { useEffect, useState } from 'react'
import { FoldingBanner } from '../components/FoldingBanner'
import bannerStyles from '../components/OfflineBanner.module.css'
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

/**
 * `words` in the app's own notice box. `unsaid` draws the same box at the same size with the words out of the page's text:
 * no reader, search or copy finds them.
 */
function Notice({ words, unsaid = false }: { words: string; unsaid?: boolean }) {
  const said = (text: string) => (unsaid ? { 'data-unsaid': text } : { children: text })
  return (
    <FoldingBanner icon={words === OFFLINE ? <OfflineCloudIcon /> : null} live={false} centred>
      {words === OFFLINE ? (
        <>
          <p className={bannerStyles.title} {...said(OFFLINE_SENTENCES[0])} />{' '}
          <p className={bannerStyles.sub} {...said(OFFLINE_SENTENCES[1])} />
        </>
      ) : (
        <p className={bannerStyles.title} {...said(words)} />
      )}
    </FoldingBanner>
  )
}

/**
 * The line, in a box that comes and goes as the app's banner does, and in a region that is there before it, so that a
 * screen reader says it.
 *
 * Its room is as tall as the tallest line that can come, at any width and size of text, since every one of them is laid out
 * in it unseen. So the buttons never move: each opens its own account, and a second tap must not land on the other one.
 */
export function SignInLine({ line, first }: { line: string | null; first: string | null }) {
  const room = first === null ? linesThatCanCome() : [...linesThatCanCome(), first]
  return (
    <div className={styles.room}>
      {room.map((words, i) => (
        <div key={i} className={styles.unseen} aria-hidden>
          <Notice words={words} unsaid />
        </div>
      ))}
      <div role="status" aria-live="polite">
        <PresenceValue value={useSpoken(line)} exitMs={EXIT_MS.fold}>
          {(words) => <Notice words={words} />}
        </PresenceValue>
      </div>
    </div>
  )
}
