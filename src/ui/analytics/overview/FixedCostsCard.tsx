import type { FixedCostItem } from '#src/engine/index.ts'
import { formatCentsCompact, shortMonthYearLabel } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { NeedsCard } from '../shared/NeedsLine'
import { ChargesLine } from '../HistoryNote'
import type { ChargesState } from '#src/ui/useHistoryWatch.ts'
import styles from './overview.module.css'

const RHYTHM = { monthly: 'monthly', quarterly: 'every 3 months', yearly: 'yearly' } as const

function detailOf(item: FixedCostItem): string {
  if (item.kind === 'instalment') {
    return item.payment ? `instalment ${item.payment.index} of ${item.payment.total}` : 'instalment plan'
  }
  return `${RHYTHM[item.frequency]}, last charged ${shortMonthYearLabel(item.lastMonth!)}`
}

/**
 * The charges counted as fixed, so the split between fixed and flexible never has to be taken
 * on faith. Closed by default: it is a reference, not a headline. `charges` is set while the recurring charges are
 * fetched or failed, and says so outside the fold, since the count in its summary can change.
 */
export function FixedCostsCard({ items, charges = null }: { items: FixedCostItem[]; charges?: ChargesState }) {
  const format = useMoneyFormat()
  if (items.length === 0) {
    return (
      <NeedsCard title="Detected fixed costs" after={<ChargesLine state={charges} />}>
        Shows once a charge repeats 3 times (monthly, every 3 months or yearly), or you have an instalment plan.
      </NeedsCard>
    )
  }
  return (
    <Card>
      <details className={styles.fixedDetails}>
        <summary className={styles.fixedSummary}>Detected fixed costs ({items.length})</summary>
        <p className={styles.cardSub}>
          What the app counts as fixed. A charge missing here has not repeated 3 times at a regular rhythm yet. The ones
          marked as in the budget are taken out of this month&apos;s flexible pace budget.
        </p>
        <div className={styles.fixedList}>
          {items.map((item) => (
            <div key={item.key} className={styles.fixedRow}>
              <span className={styles.fixedName}>
                {item.name}
                <small className={styles.fixedDetail}>{detailOf(item)}</small>
              </span>
              {item.inPaceBudget && <span className={styles.fixedTag}>in the budget</span>}
              <span className={styles.kvValue}>{formatCentsCompact(item.amountCents, format)}</span>
            </div>
          ))}
        </div>
      </details>
      <ChargesLine state={charges} />
    </Card>
  )
}
