import styles from './ReviewList.module.css'

/** What the tie offers when the pair may be a card's bill: Mark paid when one tap may mark it, else nothing. */
export type TieBill = { label?: string; onMark?: () => void } | null

/**
 * The heading over two waiting payments that may be one bill: the bank's announcement and the charge it then reported.
 * It is a guess, so it only warns. The button removes the announcement and leaves the charge to be reviewed; without
 * write access there is no button and the sentence says what to do.
 *
 * When the pair may be a card's bill (`bill`) it asks that instead, and the only button is Mark paid, for a sender the
 * person said before is that card's bill; otherwise both rows say Review.
 */
export function PairTie({
  amount,
  bill = null,
  onDismiss,
}: {
  amount: string
  bill?: TieBill
  onDismiss?: (() => void) | undefined
}) {
  if (bill) return <BillTie bill={bill} />
  return (
    <div className={styles.tieHead}>
      <p>
        <b>Is this a duplicate?</b>
        {onDismiss ? null : "If it's duplicated, add only one."}
      </p>
      {onDismiss ? (
        <button
          type="button"
          className={styles.pill}
          aria-label={`Dismiss duplicate: the notice, ${amount}`}
          onClick={onDismiss}
        >
          <span className={`${styles.face} ${styles.outline}`}>Dismiss duplicate</span>
        </button>
      ) : null}
    </div>
  )
}

/** The tie of a pair that may be a card's bill: one bill said twice, so no duplicate to dismiss. */
function BillTie({ bill }: { bill: NonNullable<TieBill> }) {
  return (
    <div className={styles.tieHead}>
      <p>
        <b>Card bill?</b>
      </p>
      {bill.onMark ? (
        <button type="button" className={styles.pill} aria-label={bill.label} onClick={bill.onMark}>
          <span className={`${styles.face} ${styles.outline}`}>Mark paid</span>
        </button>
      ) : null}
    </div>
  )
}
