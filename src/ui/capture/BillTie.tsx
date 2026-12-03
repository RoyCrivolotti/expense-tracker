import { Pill } from './Pill'
import styles from './ReviewList.module.css'

/** What the heading over a card's bill told twice offers: Mark paid when one tap may mark it, else nothing. */
export type TieBill = { label?: string; onMark?: () => void }

/**
 * The heading over two waiting payments that may be one card's bill. Its only button is Mark paid, for a sender the
 * person said before is that card's bill; otherwise both rows say Review.
 */
export function BillTie({ bill }: { bill: TieBill }) {
  return (
    <div className={styles.tieHead}>
      <p>
        <b>Card bill?</b>
      </p>
      {bill.onMark ? <Pill face="Mark paid" look="outline" acts={bill.label} onPress={bill.onMark} /> : null}
    </div>
  )
}
