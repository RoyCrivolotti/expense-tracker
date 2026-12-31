import { useMemo, type ComponentProps } from 'react'
import type { AnalyticsBasis, SpendingGroupBy, SpendingGroupRow } from '#src/engine/index.ts'
import { fullMonthLabel } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { chargesState, useHistoryWatch } from '#src/ui/useHistoryWatch.ts'
import { ChargesLine, HistoryNote } from '../HistoryNote'
import type { TransactionsEntry } from '#src/ui/tabs/transactionsEntry.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { Modal } from '#src/ui/components/Modal.tsx'
import { PresenceValue } from '#src/ui/components/Presence.tsx'
import { EXIT_MS } from '#src/ui/hooks/motion.ts'
import { useIsMobile } from '#src/ui/hooks/useIsMobile.ts'
import { GroupByControl } from './GroupByControl'
import { presetFor } from './presetFor'
import { SpendingDetailBody } from './SpendingDetailBody'
import { SpendingCard } from './SpendingCard'
import { spendingDetail } from './spendingModel'
import { monthUnsaved } from '../unsavedMonths'
import { useSpendingSelection } from './useSpendingSelection'
import styles from './spending.module.css'

function Detail({
  model,
  months,
  month,
  basis,
  groupBy,
  row,
  today,
  openMonth,
  onOpenTransactions,
}: {
  model: ExpenseModel
  months: string[]
  month: string
  basis: AnalyticsBasis
  groupBy: SpendingGroupBy
  row: SpendingGroupRow
  today: string
  openMonth: string
  onOpenTransactions?: ((preset: TransactionsEntry) => void) | undefined
}) {
  const detail = useMemo(
    () => spendingDetail(model, { months, month, basis, groupBy, key: row.key, today, openMonth }),
    [model, months, month, basis, groupBy, row.key, today, openMonth],
  )
  const preset = presetFor(groupBy, row, month, basis)
  return (
    <>
      <ChargesLine state={groupBy === 'fixedFlexible' ? chargesState(model) : null} />
      <SpendingDetailBody
        detail={detail}
        model={model}
        onOpenTransactions={preset && onOpenTransactions ? () => onOpenTransactions(preset) : undefined}
        rowsUnsaved={monthUnsaved(model, month)}
      />
    </>
  )
}

interface Props {
  model: ExpenseModel
  month: string
  basis: AnalyticsBasis
  today: string
  /** The budget month `today` falls in (rollover-aware). */
  openMonth: string
  onOpenTransactions?: ((preset: TransactionsEntry) => void) | undefined
}

/** Where does the money go? Ranked rows with drill-down, or the exact grid with export. */
export function SpendingView({ model, month, basis, today, openMonth, onOpenTransactions }: Props) {
  useHistoryWatch(model)
  const isMobile = useIsMobile()
  const sel = useSpendingSelection(model, month, basis, today, openMonth)
  const { groupBy, selected } = sel
  const showDetail = sel.mode === 'list' && !isMobile && selected
  const detailShared = { model, months: model.months, month, basis, groupBy, today, openMonth, onOpenTransactions }

  return (
    <div className={styles.stack}>
      <HistoryNote model={model} />
      {/* The grid is categories-only, so a grouping over it would lie. */}
      {sel.mode === 'list' && (
        <GroupByControl value={groupBy} onChange={sel.changeGroupBy} hasLabels={model.dataset.labels.length > 0} />
      )}

      <div className={showDetail ? styles.split : undefined}>
        <SpendingCard model={model} month={month} basis={basis} sel={sel} />
        {showDetail && (
          <Card className={styles.detailCard}>
            <h3 className={styles.detailTitle}>{selected.name}</h3>
            <Detail {...detailShared} row={selected} />
          </Card>
        )}
      </div>

      {isMobile && (
        <PresenceValue value={selected} exitMs={EXIT_MS.sheet}>
          {(row) => (
            <MobileDetail month={month} onClose={() => sel.setSelectedKey(null)} shared={detailShared} row={row} />
          )}
        </PresenceValue>
      )}
    </div>
  )
}

function MobileDetail({
  month,
  onClose,
  shared,
  row,
}: {
  month: string
  onClose: () => void
  shared: Omit<ComponentProps<typeof Detail>, 'row'>
  row: SpendingGroupRow
}) {
  return (
    <Modal title={row.name} subtitle={fullMonthLabel(month)} onClose={onClose}>
      <Detail {...shared} row={row} />
    </Modal>
  )
}
