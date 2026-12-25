import { Money } from './Money'
import type { BudgetStatus } from '#src/engine/categoryBudget.ts'
import { CategoryIcon } from '../components/CategoryIcon'
import styles from './BudgetBar.module.css'

interface BudgetBarProps {
  name: string
  icon?: string | undefined
  actualCents: number
  budgetCents: number
  ratio: number
  status: BudgetStatus
  total?: boolean | undefined
}

export function BudgetBar({ name, icon, actualCents, budgetCents, ratio, status, total }: BudgetBarProps) {
  // Nothing spent, or a credit, leaves the track empty; any real spend shows at least a sliver.
  const pct = actualCents === 0 || status === 'credit' ? 0 : Math.max(2, Math.min(100, Math.round(ratio * 100)))
  return (
    <div className={`${styles.row}${total ? ` ${styles.totalRow}` : ''}`}>
      <div className={styles.head}>
        <span className={styles.name}>
          {!total && <CategoryIcon icon={icon} name={name} />} {name}
        </span>
        <span className={styles.values}>
          {/* Money prints |cents| unless told otherwise, so a credited category
              read "200,00 € / 120,00 €" — indistinguishable from being 67% over
              — while the bar sat empty and the words beside it said the opposite. Only the
              negative case takes a sign; spending must not render as "+133,55 €". */}
          <Money cents={actualCents} signed={actualCents < 0} />{' '}
          <span className={styles.muted}>
            / <Money cents={budgetCents} />
          </span>
        </span>
      </div>
      <div className={styles.barLine}>
        <div className={styles.track}>
          <div className={`${styles.fill} ${styles[status]}`} style={{ width: `${pct}%` }} />
        </div>
        {budgetCents > 0 && actualCents !== 0 && (
          <span
            className={`${styles.percent} ${styles[`${status}Text`] ?? ''}`}
            title={status === 'credit' ? 'More came back into this category than went out this month' : undefined}
          >
            {status === 'credit' ? 'Money back' : `${Math.round(ratio * 100)}%`}
          </span>
        )}
      </div>
    </div>
  )
}
