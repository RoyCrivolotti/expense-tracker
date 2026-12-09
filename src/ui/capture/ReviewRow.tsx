import { useId, useRef, type ReactNode } from 'react'
import { paymentDirection } from '#src/domain/capture/direction.ts'
import type { SeriesFit } from '#src/domain/capture/seriesMatch.ts'
import { FadingText, Fold, Folds } from '../components/Folds'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { BillTie } from './BillTie'
import { Pill } from './Pill'
import type { ReviewApi } from './useReviewApi'
import type { ReviewView } from './reviewFields'
import { signedAmount } from './reviewFormat'
import { rowButton, rowNote, rowTitle, rowWhen, type RowNote, type RowPlace } from './reviewRowText'
import { mayBeBill, type Asked } from './samePair'
import { EntryLine, SameAnswers, SameHead } from './SameQuestion'
import { pairedWhen } from './sameText'
import styles from './ReviewList.module.css'

/** Opens the add form on a payment, filled from `series` when the person picked one of the series its hint offers. */
export type OnReview = (
  view: ReviewView,
  series?: SeriesFit,
) => void

/** Where a row sits in a question: the first of its two, the second, or alone with an entry already in the app. */
type Tie = 'top' | 'bottom' | 'alone' | null

const TIE_CLASS = { top: styles.tieTop, bottom: styles.tieBottom, alone: styles.tieAlone } as const

function Amount({ view, text }: { view: ReviewView; text: string }) {
  if (view.amountCents === null) return <span className={styles.noAmount}>No amount</span>
  const direction = paymentDirection(view.type)
  return (
    <span className={`${styles.amount} ${direction === 'in' ? styles.in : ''}`}>
      {text}
      {direction ? <span className={styles.srOnly}>{direction === 'in' ? ' money in' : ' money out'}</span> : null}
    </span>
  )
}

function Note({ note, failure }: { note: RowNote; failure: string | undefined }) {
  if (note.tone === 'plain') return <>{note.text}</>
  if (note.tone === 'bad')
    return (
      <span role="alert" className={styles.bad}>
        {note.text}
        <span className={styles.srOnly}>: {failure}</span>
      </span>
    )
  return <span className={styles[note.tone]}>{note.text}</span>
}

/**
 * The row's button when it acts on its own: what it says, what a screen reader hears, and what a press does. A tied
 * row leaves Mark paid to the tie, which says it once for both, and a bill one tap may not mark says Review.
 */
function actingPill(
  view: ReviewView,
  review: ReviewApi,
  spoken: string,
  tied: boolean,
) {
  const button = rowButton(view)
  if (button === 'add')
    return { face: 'Add', look: 'add' as const, acts: `Add ${spoken}`, onPress: () => review.add(view) }
  if (button === 'mark-paid' && !tied && review.mayMark(view))
    return {
      face: 'Mark paid',
      look: 'add' as const,
      acts: review.markLabel(view),
      onPress: () => review.markPaid(view),
    }
  return null
}

/** What the heading over a card's bill told twice offers, or null when the row is in no such pair. */
function tieBill(
  view: ReviewView,
  review: ReviewApi,
) {
  const pair = review.pairs.get(view.rec.id)
  if (!pair || !mayBeBill(view, pair)) return null
  const ready = [view, pair.other].find((v) => v.cardBill.kind === 'ready')
  return ready && review.canWrite && review.mayMark(ready)
    ? { label: review.markLabel(ready), onMark: () => review.markPaid(ready) }
    : {}
}

/** The heading over the items of a question, above the first. */
function TieHead({ view, asked, review }: { view: ReviewView; asked: Asked | null; review: ReviewApi }) {
  const bill = tieBill(view, review)
  if (bill) return <BillTie bill={bill} />
  return asked ? <SameHead asked={asked} canWrite={review.canWrite} /> : null
}

/** What comes under the last item of a question: the entry it is about, when it is one, and the two answers. */
function TieFoot({ asked, review }: { asked: Asked; review: ReviewApi }) {
  return (
    <>
      {asked.entry ? <EntryLine asked={asked} /> : null}
      {review.canWrite ? <SameAnswers asked={asked} onAnswer={review.answer} /> : null}
    </>
  )
}

/** A row with what its question, if any, puts above it and under it. */
function Questioned({
  view,
  tie,
  review,
  children,
}: Omit<RowProps, 'place' | 'today' | 'onReview'> & { children: ReactNode }) {
  const asked = review.asked(view)
  return (
    <>
      <Fold show={tie === 'top' || tie === 'alone'}>
        <TieHead view={view} asked={asked} review={review} />
      </Fold>
      {children}
      <Fold show={asked !== null && (tie === 'bottom' || tie === 'alone')}>
        {asked ? <TieFoot asked={asked} review={review} /> : null}
      </Fold>
    </>
  )
}

/** The day or time under the amount. A row beside the one it was asked about gives its own day, whatever the heading. */
function whenOf(
  view: ReviewView,
  { review, place, today }: Pick<RowProps, 'review' | 'place' | 'today'>,
): string {
  const other = review.pairs.get(view.rec.id)?.other ?? null
  if (other || review.asked(view)) return pairedWhen(view, other, today)
  return rowWhen(view, review.under.has(view.rec.id) ? 'card' : place, today)
}

interface RowProps {
  view: ReviewView
  place: RowPlace
  tie: Tie
  today: string
  review: ReviewApi
  onReview: OnReview
}

/**
 * One payment to review, on one line: the amount with its day, the name with one note, and one button. Tapping
 * anywhere else on the row opens the review view, which is where a payment is changed or not added. Without write
 * access (an offline copy) it is shown and nothing can be pressed.
 */
export function ReviewRow({ view, place, tie, today, review, onReview }: RowProps) {
  const format = useMoneyFormat()
  const failure = review.failures.get(view.rec.id)
  const title = rowTitle(view)
  const when = whenOf(view, { review, place, today })
  const amount = signedAmount(view, format)
  const spoken = `${title.long}, ${amount || 'no amount'}`
  const note = useId()
  const said = rowNote(view, place, today, failure !== undefined, format)
  const tap = useRef<HTMLButtonElement>(null)
  // The Review pill is not a stop of its own, so a press on it is the row's press: the focus goes to the row's
  // button, which is where it comes back to when the form closes.
  const fromPill = () => {
    tap.current?.focus({ preventScroll: true })
    onReview(view)
  }
  return (
    <Questioned view={view} tie={tie} review={review}>
      <div className={`${styles.line} ${review.canWrite ? '' : styles.plain}`}>
        <div className={styles.lead}>
          <Amount view={view} text={amount} />
          <span className={styles.when}>{when}</span>
        </div>
        <div className={styles.mid}>
          <div className={`${styles.title} ${view.unnamed ? styles.unnamed : ''}`}>
            {review.canWrite ? (
              <button
                ref={tap}
                type="button"
                className={styles.tap}
                aria-label={`Review ${spoken}, ${when}`}
                data-review-id={view.rec.id}
                aria-describedby={note}
                onClick={() => onReview(view)}
              >
                <FadingText className={styles.text} text={title.text} />
              </button>
            ) : (
              title.text
            )}
          </div>
          <p id={note} className={styles.meta}>
            <FadingText className={styles.note} text={said.text}>
              <Note note={said} failure={failure} />
            </FadingText>
          </p>
        </div>
        {review.canWrite ? (
          <Pill
            {...(actingPill(view, review, spoken, tie !== null) ?? {
              face: 'Review',
              look: 'review',
              onPress: fromPill,
            })}
          />
        ) : null}
      </div>
    </Questioned>
  )
}

/** Rows in the order given, with the two of a question tied when they sit one under the other. */
export function ReviewRows({ views, ...row }: Omit<RowProps, 'view' | 'tie'> & { views: readonly ReviewView[] }) {
  const tieOf = (i: number): Tie => {
    const other = row.review.pairs.get(views[i]!.rec.id)?.other.rec.id
    if (other === undefined) return row.review.asked(views[i]!) ? 'alone' : null
    return views[i + 1]?.rec.id === other ? 'top' : views[i - 1]?.rec.id === other ? 'bottom' : null
  }
  const itemOf = (
    view: ReviewView,
    i: number,
  ) => {
    const tie = tieOf(i)
    return {
      key: view.rec.id,
      className: `${styles.row} ${tie ? TIE_CLASS[tie] : ''}`,
      node: <ReviewRow view={view} tie={tie} {...row} />,
    }
  }
  return (
    <ul className={styles.rows}>
      <Folds as="li" items={views.map(itemOf)} />
    </ul>
  )
}
