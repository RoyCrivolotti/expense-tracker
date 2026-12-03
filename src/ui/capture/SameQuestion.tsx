import type { MouseEvent } from 'react'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { endDoubleTap } from './doubleTap'
import { Pill } from './Pill'
import { signedAmount, weekdayDay } from './reviewFormat'
import type { Asked } from './samePair'
import { itemNames, keepsLine } from './sameText'
import type { ReviewApi } from './useReviewApi'
import styles from './ReviewList.module.css'

/** The question over its two items, with what a yes keeps. Without write access it has no answer, so it says only itself. */
export function SameHead({ asked, canWrite }: { asked: Asked; canWrite: boolean }) {
  return (
    <div className={styles.tieHead}>
      <p>
        <b>Same payment?</b>
        {canWrite ? keepsLine(asked) : null}
      </p>
    </div>
  )
}

/** The entry already in the app that a payment is asked about, as a row with nothing to press. */
export function EntryLine({ asked }: { asked: Asked & { entry: object } }) {
  const format = useMoneyFormat()
  const { goes, entry } = asked
  const amountCents = Math.abs(entry.amountCents ?? goes.amountCents ?? 0)
  return (
    <div className={`${styles.line} ${styles.plain} ${styles.entry}`}>
      <div className={styles.lead}>
        <span className={styles.amount}>{signedAmount({ ...goes, amountCents, reasons: [] }, format)}</span>
        <span className={styles.when}>{weekdayDay(entry.date)}</span>
      </div>
      <div className={styles.mid}>
        <div className={styles.title}>{entry.description}</div>
        <p className={styles.meta}>Already added</p>
      </div>
    </div>
  )
}

/** Where the focus goes once a question is answered: the payment that stays, else the one that takes its place. */
function focusAfter(
  from: HTMLElement,
  { goes, kept }: Asked,
  same: boolean,
) {
  const list = from.closest('[role="dialog"], section')
  const rows = [...(list?.querySelectorAll<HTMLElement>('[data-review-id]') ?? [])]
  const at = rows.findIndex((r) => r.dataset.reviewId === goes.rec.id)
  const stays = rows.find((r) => r.dataset.reviewId === (kept ?? (same ? undefined : goes))?.rec.id)
  const next = stays ?? rows[at + 1] ?? rows[at - 1] ?? list?.querySelector<HTMLElement>('h2 button, h2')
  next?.focus({ preventScroll: true })
}

/** The two answers, under the two items they are about. */
export function SameAnswers({ asked, onAnswer }: { asked: Asked; onAnswer: ReviewApi['answer'] }) {
  const press = (same: boolean) => (e: MouseEvent<HTMLButtonElement>) => {
    endDoubleTap(e)
    focusAfter(e.currentTarget, asked, same)
    onAnswer(asked, same)
  }
  const items = itemNames(asked)
  return (
    <div className={styles.answers}>
      <Pill face="Yes, same" look="review" acts={`Yes, same: ${items}`} onPress={press(true)} />
      <Pill face="No, different" look="outline" acts={`No, different: ${items}`} onPress={press(false)} />
    </div>
  )
}
