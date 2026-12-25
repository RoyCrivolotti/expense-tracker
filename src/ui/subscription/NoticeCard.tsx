import { useId, type ReactNode } from 'react'
import { LockIcon } from '../access/LockIcon'
import { exitVars } from '../hooks/motion'
import { useExit } from '../hooks/usePresence'
import { BUTTON, LINE_BUTTON, type Act, type CardWords, type LineWords, type Place } from './subscriptionWords'
import type { Looked } from './useSubscriptionActs'
import { LookedLine } from './WhereToBuy'
import styles from './SubscriptionNotice.module.css'

/** Ways on that buy nothing and change nothing, drawn quietly as the design has them. */
const QUIET_ACTS: ReadonlySet<Act> = new Set(['subscribed', 'try-again'])

/** Takes its height in and out of the page, as the app's banner does. */
export function Fold({ children }: { children: ReactNode }) {
  const { leaving, exitMs } = useExit()
  return (
    <div
      className={leaving ? `${styles.fold} ${styles.folding}` : styles.fold}
      style={exitVars(leaving, exitMs)}
      inert={leaving}
    >
      <div className={styles.foldInner}>{children}</div>
    </div>
  )
}

function InfoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.6v.1" />
    </svg>
  )
}

export function Card({
  words,
  run,
  looked,
  first,
}: {
  words: CardWords
  run: (act: Act) => void
  looked: Looked
  first: Place['first']
}) {
  const titleId = useId()
  // The free month's last week is a quiet warning in the banner's shape, with its one way on as a link.
  if (words.warn && words.acts.every((act) => act === 'see-plans'))
    return (
      <section className={styles.notice} aria-labelledby={titleId}>
        <span className={styles.icon}>
          <InfoIcon />
        </span>
        <div className={styles.noticeText}>
          <h2 id={titleId} className={styles.noticeTitle}>
            {words.title}
          </h2>
          <p className={styles.noticeSub}>{words.text}</p>
          {words.acts.map((act) => (
            <button key={act} type="button" className={styles.link} onClick={() => run(act)}>
              {BUTTON[act]}
            </button>
          ))}
        </div>
      </section>
    )
  return (
    <section className={words.warn ? `${styles.card} ${styles.warn}` : styles.card} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.title}>
        {words.title}
      </h2>
      <p className={styles.text}>{words.text}</p>
      {words.acts.length > 0 ? (
        <div className={styles.acts}>
          {words.acts.map((act, index) => (
            <button
              key={act}
              type="button"
              className={index === 0 && !QUIET_ACTS.has(act) ? styles.act : `${styles.act} ${styles.quiet}`}
              onClick={() => run(act)}
            >
              {BUTTON[act]}
            </button>
          ))}
        </div>
      ) : null}
      {words.acts.includes('subscribed') ? <LookedLine looked={looked} first={first} /> : null}
      {words.small ? <p className={styles.small}>{words.small}</p> : null}
    </section>
  )
}

export function Line({ words, run }: { words: LineWords; run: (act: Act) => void }) {
  return (
    <div className={styles.line} role="status">
      <span className={styles.icon}>
        <LockIcon aria-hidden />
      </span>
      <span className={styles.lineText}>{words.text}</span>
      <button type="button" className={styles.link} onClick={() => run(words.act)}>
        {LINE_BUTTON[words.act]}
      </button>
    </div>
  )
}
