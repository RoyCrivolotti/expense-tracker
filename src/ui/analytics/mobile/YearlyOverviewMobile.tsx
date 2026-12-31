import { useMemo } from 'react'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { sumsOf } from '#src/ui/modelSums.ts'
import { computeYearlyOverview, formatCents, fullMonthLabel } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import styles from './mobile.module.css'

export function YearlyOverviewMobile({ model }: { model: ExpenseModel }) {
  const sums = sumsOf(model)
  const rows = useMemo(() => computeYearlyOverview(sums.transactions, sums.settings), [sums])

  if (rows.length === 0) return null

  return (
    <div className={styles.section}>
      <p className={styles.hint}>Cash, investments and net worth at the end of each month.</p>
      {rows.map((r) => (
        <div key={r.month} className={styles.monthCard}>
          <div className={styles.monthHeader}>{fullMonthLabel(r.month)}</div>
          <Row label="Income" cents={r.incomeCents} color="var(--exp-income)" />
          <Row
            label="Net saving"
            cents={r.netSavingCents}
            color={r.netSavingCents >= 0 ? 'var(--exp-income)' : 'var(--exp-expense)'}
          />
          <Row label="Expected cash" cents={r.expectedCashCents} alwaysShow />
          <Row label="Investments" cents={r.investmentBalanceCents} alwaysShow />
          <Row label="Net worth" cents={r.netWorthCents} alwaysShow bold />
        </div>
      ))}
    </div>
  )
}

function Row({
  label,
  cents,
  color,
  alwaysShow,
  bold,
}: {
  label: string
  cents: number
  color?: string
  alwaysShow?: boolean
  bold?: boolean
}) {
  const format = useMoneyFormat()
  const display = cents === 0 && !alwaysShow ? '—' : formatCents(cents, format, false)
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      <span
        className={styles.rowValue}
        style={{ ...(color ? { color } : {}), ...(bold ? { fontWeight: 'var(--weight-title)' } : {}) }}
      >
        {display}
      </span>
    </div>
  )
}
