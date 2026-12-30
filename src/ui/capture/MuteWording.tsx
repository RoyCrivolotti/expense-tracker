import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import type { TransactionSeed } from '../actions'
import type { SeedMute } from '../seedQueue'
import { Presence } from '../components/Presence'
import { EXIT_MS, exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import { endDoubleTap } from './doubleTap'
import styles from './Review.module.css'

/** The second tap, for a wording the person has added payments from: how many, and what muting it means. */
function Confirm({
  id,
  added,
  onMute,
  onKeep,
}: {
  id: string
  added: number
  onMute: (e: MouseEvent) => void
  onKeep: () => void
}) {
  const { leaving, exitMs } = useExit()
  const block = useRef<HTMLDivElement>(null)
  // It opens at the end of the form, where the pinned buttons may cover it.
  useEffect(() => block.current?.scrollIntoView?.({ block: 'nearest' }), [])
  return (
    <div
      id={id}
      ref={block}
      className={`${styles.bill} ${leaving ? styles.billLeaving : ''}`}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
    >
      <p className={styles.billText} role="alert">
        You have added {added} {added === 1 ? 'payment' : 'payments'} from notifications worded like this. New ones will
        not show up.
      </p>
      <div className={styles.duplicateActions}>
        <button type="button" className={`${styles.muteButton} ${styles.muteAnswer}`} onClick={onKeep}>
          Keep them
        </button>
        <button
          type="button"
          className={`${styles.muteButton} ${styles.muteAnswer} ${styles.muteConfirm}`}
          onClick={onMute}
        >
          Never recommend them
        </button>
      </div>
    </div>
  )
}

/**
 * At the end of the review view: stops recommending payments from notifications worded like this one. The words it
 * mutes are quoted on a line above the button, which may run to several lines, so the button's own label never does.
 * One tap for a wording the person never added a payment from, two for one they did. Each press ends a double tap, so
 * its second half reaches nothing that came up under the finger.
 */
export default function MuteWording({
  mute,
  onLeave,
}: {
  mute: SeedMute
  onLeave: (following: TransactionSeed | undefined) => void
}) {
  const [asked, setAsked] = useState(false)
  // Kept while the question leaves, so it goes as it was.
  const [added, setAdded] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const wordsId = useId()
  const go = (confirmed: boolean) => onLeave(mute.mute(confirmed))
  const press = (e: MouseEvent) => {
    endDoubleTap(e)
    if (asked) return
    const count = mute.added()
    if (count === 0) return go(false)
    setAdded(count)
    setAsked(true)
  }
  const confirm = (e: MouseEvent) => {
    endDoubleTap(e)
    go(true)
  }
  const keep = () => {
    setAsked(false)
    button.current?.focus({ preventScroll: true })
  }
  return (
    <div className={styles.mute}>
      <p id={wordsId} className={styles.muteWords}>
        Notifications worded “{mute.words}”
      </p>
      <button
        ref={button}
        type="button"
        className={styles.muteButton}
        aria-describedby={wordsId}
        aria-expanded={asked}
        aria-controls={asked ? id : undefined}
        onClick={press}
      >
        Never recommend these
      </button>
      <Presence show={asked} exitMs={EXIT_MS.fold}>
        <Confirm id={id} added={added} onMute={confirm} onKeep={keep} />
      </Presence>
    </div>
  )
}
