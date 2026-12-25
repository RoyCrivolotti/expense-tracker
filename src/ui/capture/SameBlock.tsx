import { useCallback, useEffect, useRef, useSyncExternalStore, type MouseEvent } from 'react'
import type { SeedSame, SeedSameAsk, TransactionSeed } from '../actions'
import { Folds } from '../components/Folds'
import type { FormFields, Setter } from '../components/transactionFormState'
import { clearOfCovers } from '../hooks/useFieldReveal'
import { endDoubleTap } from './doubleTap'
import styles from './Review.module.css'

/** Hands the form a way to show this question, outside render, and takes it back unless another has taken its place. */
function offerShow(
  same: SeedSame,
  show: () => void,
) {
  same.show = show
  return () => {
    if (same.show === show) same.show = undefined
  }
}

function Question({
  ask,
  same,
  onAnswer,
}: {
  ask: SeedSameAsk
  same: SeedSame
  onAnswer: (
    e: MouseEvent,
    yes: boolean,
  ) => void
}) {
  const block = useRef<HTMLElement>(null)
  const show = useCallback(() => {
    const el = block.current
    if (!el) return
    el.scrollIntoView?.({ block: 'center' })
    clearOfCovers(el)
    el.focus({ preventScroll: true })
  }, [])
  useEffect(() => offerShow(same, show), [same, show])
  // It came above fields the person has scrolled past, as the answer to a press on Add.
  useEffect(() => {
    if (ask.refused) show()
  }, [ask.refused, show])
  return (
    <section ref={block} tabIndex={-1} aria-label="Same payment?" className={styles.same}>
      <p className={styles.sameHead}>
        <b>Same payment?</b>
        <span>{ask.keeps}</span>
      </p>
      <div className={styles.entry}>
        <span className={styles.entryName}>{ask.other.name}</span>
        <span className={styles.entryMeta}>
          <span className={styles.entryAmount}>{ask.other.amount}</span> · {ask.other.detail}
        </span>
      </div>
      <div className={styles.sameAnswers}>
        <button
          type="button"
          className={styles.duplicateLink}
          aria-label={`Yes, same: ${ask.items}`}
          onClick={(e) => onAnswer(e, true)}
        >
          Yes, same
        </button>
        <button
          type="button"
          className={styles.duplicateLink}
          aria-label={`No, different: ${ask.items}`}
          onClick={(e) => onAnswer(e, false)}
        >
          No, different
        </button>
      </div>
    </section>
  )
}

type Named = { description: string; categoryId: number }

/**
 * Fills the name and category a yes gave the payment on screen, only where the person has chosen none, and takes back
 * what it filled when the yes is undone, unless they changed it since.
 */
function useNamed(
  key: string,
  form: FormFields,
  set: Setter,
) {
  const filled = useRef<{ key: string; named: Named; gone: boolean } | null>(null)
  useEffect(() => {
    const was = filled.current
    if (!was) return
    // The question is still here for a moment after its answer. Only its coming back is an undo.
    if (was.key !== key) was.gone = true
    if (was.key !== key || !was.gone) return
    filled.current = null
    if (was.named.description && form.description === was.named.description) set('description', '')
    if (was.named.categoryId && form.categoryId === was.named.categoryId) set('categoryId', 0)
  }, [key, form.description, form.categoryId, set])
  return (named: { description: string; categoryId: number | null }) => {
    const fill = {
      description: form.description === '' ? named.description : '',
      categoryId: form.categoryId === 0 ? (named.categoryId ?? 0) : 0,
    }
    if (fill.description) set('description', fill.description)
    if (fill.categoryId) set('categoryId', fill.categoryId)
    filled.current = { key, named: fill, gone: false }
  }
}

/**
 * "Same payment?" in the review view, above the fields: the other item, what a yes keeps, and the two answers. A yes that
 * removes the payment on screen moves the form on, as "Don't add" does. Any other answer leaves it here, and the next
 * question about the payment takes this one's place.
 */
export default function SameBlock({
  same,
  form,
  set,
  onLeave,
}: {
  same: SeedSame
  form: FormFields
  set: Setter
  onLeave: (following: TransactionSeed | undefined) => void
}) {
  const key = useSyncExternalStore(same.watch, same.key)
  const fill = useNamed(key, form, set)
  const answer = (
    e: MouseEvent,
    yes: boolean,
  ) => {
    endDoubleTap(e)
    const title = e.currentTarget.closest('[role="dialog"]')?.querySelector<HTMLElement>('h2')
    const answered = same.answer(yes)
    if (answered.leaves) return onLeave(answered.following)
    title?.focus({ preventScroll: true })
    if (answered.named) fill(answered.named)
  }
  const ask = key === '' ? null : same.ask()
  return (
    <Folds
      items={
        ask ? [{ key, className: styles.sameFold, node: <Question ask={ask} same={same} onAnswer={answer} /> }] : []
      }
    />
  )
}
