import { useId } from 'react'
import { ConfirmFrame } from '../components/ConfirmSheet'
import confirm from '../components/ConfirmSheet.module.css'
import { CloseIcon } from '../icons'
import { Egg } from './Egg'
import type { CardOutcome, SheetOutcome } from './purchaseOutcome'
import {
  BACK,
  CLOSE,
  CONFIRMING,
  ELSEWHERE,
  NOT_RUNNING,
  OK,
  THANK_YOU,
  TRY_NOW,
  UNCONFIRMED,
  UNCONFIRMED_STOPPED,
  WAITING,
} from './purchaseWords'
import styles from './SubscriptionNotice.module.css'

function Spinner() {
  return <span className={styles.spinner} aria-hidden />
}

function Close({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className={styles.close} aria-label={CLOSE} onClick={onClose}>
      <CloseIcon />
    </button>
  )
}

/** "Thank you", and nothing else: the egg fills while she looks, and × takes it away. */
function Done({ title, onClose }: { title: string; onClose: () => void }) {
  const titleId = useId()
  return (
    <section className={`${styles.card} ${styles.done}`} aria-labelledby={titleId}>
      <Egg share={1} from={0} size={64} />
      <h2 id={titleId} className={`${styles.title} ${styles.doneTitle}`}>
        {title}
      </h2>
      <Close onClose={onClose} />
    </section>
  )
}

/**
 * Something under way, or said of a purchase, with what it is; for one, a way to try again, and for all but the
 * confirming, × to put it away. `busy` turns the spinner, while the page itself waits.
 */
function Said({
  title,
  text,
  busy = true,
  onTry,
  onClose,
}: {
  title: string
  text?: string
  busy?: boolean
  onTry?: (() => void) | undefined
  onClose?: (() => void) | undefined
}) {
  const titleId = useId()
  const close = onClose ? ` ${styles.closable}` : ''
  return (
    <section className={`${styles.card} ${styles.waiting}${close}`} aria-labelledby={titleId} aria-busy={busy}>
      {busy ? <Spinner /> : null}
      <div className={styles.waitingText}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {text ? <p className={styles.text}>{text}</p> : null}
        {onTry ? (
          <button type="button" className={`${styles.act} ${styles.quiet}`} onClick={onTry}>
            {TRY_NOW}
          </button>
        ) : null}
      </div>
      {onClose ? <Close onClose={onClose} /> : null}
    </section>
  )
}

export function OutcomeCard({
  outcome,
  onTry,
  onClose,
}: {
  outcome: CardOutcome
  onTry: () => void
  onClose: () => void
}) {
  switch (outcome.kind) {
    case 'confirming':
      return <Said title={CONFIRMING} />
    case 'thanks':
      return <Done title={THANK_YOU} onClose={onClose} />
    case 'back':
      return <Done title={BACK} onClose={onClose} />
    case 'unconfirmed':
      return outcome.stopped ? (
        <Said title={UNCONFIRMED.title} text={UNCONFIRMED_STOPPED} busy={false} onTry={onTry} onClose={onClose} />
      ) : (
        <Said title={UNCONFIRMED.title} text={UNCONFIRMED.text} onTry={onTry} onClose={onClose} />
      )
    case 'waiting':
      return <Said title={WAITING.title} text={WAITING.text} onClose={onClose} />
    case 'not-running':
      return <Said title={NOT_RUNNING.title} text={NOT_RUNNING.text} busy={false} onClose={onClose} />
  }
}

/** It is another Keel account's, or the plans did not open for a reason only the page knows: said, and taken away. */
export function OutcomeSheet({ outcome, onClose }: { outcome: SheetOutcome; onClose: () => void }) {
  const { title, text } = outcome.kind === 'elsewhere' ? ELSEWHERE : outcome.words
  return (
    <ConfirmFrame onCancel={onClose} labelledBy="outcome-title" describedBy="outcome-text">
      <h2 id="outcome-title" className={confirm.title}>
        {title}
      </h2>
      <p id="outcome-text" className={confirm.message}>
        {text}
      </p>
      <div className={confirm.actions}>
        <button type="button" className={confirm.confirm} onClick={onClose}>
          {OK}
        </button>
      </div>
    </ConfirmFrame>
  )
}
