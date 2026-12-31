import type { AnalyticsBasis, SpendingGroupRow } from '#src/engine/index.ts'
import { downloadCsv, monthlySummaryCsv } from '#src/data/exportCsv.ts'
import { fullMonthLabel } from '#src/engine/index.ts'
import { monthlySummaryRows } from '../monthlySummaryRows'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { type ChargesState, chargesState } from '#src/ui/useHistoryWatch.ts'
import { ChargesLine } from '../HistoryNote'
import { Card, EmptyState } from '#src/ui/components/primitives.tsx'
import { MonthlySummaryGrid } from '../MonthlySummaryGrid'
import { SpendingControls } from './SpendingControls'
import { SpendingRow } from './SpendingRow'
import type { SpendingUnsaved } from './spendingModel'
import { NeedsLine } from '../shared/NeedsLine'
import { UNSAVED_WORDS } from '../unsavedMonths'
import type { useSpendingSelection } from './useSpendingSelection'
import tableStyles from '../analytics.module.css'
import styles from './spending.module.css'

/** One card for the list and the grid, so the switch between them keeps the focus when it is pressed. */
export function SpendingCard({
  model,
  month,
  basis,
  sel,
}: {
  model: ExpenseModel
  month: string
  basis: AnalyticsBasis
  sel: ReturnType<typeof useSpendingSelection>
}) {
  const exportGrid = () => {
    downloadCsv(
      `monthly-summary-${month}.csv`,
      monthlySummaryCsv(monthlySummaryRows(model, month, basis), model.months, month.slice(0, 4)),
    )
  }
  return (
    <Card
      className={sel.mode === 'grid' ? tableStyles.tableCard : styles.listCard}
      title={sel.mode === 'grid' ? 'Month by month' : fullMonthLabel(month)}
      titleLevel={3}
      control={
        <SpendingControls
          mode={sel.mode}
          onMode={sel.setMode}
          sortBy={sel.sortBy}
          onSort={sel.setSortBy}
          sortable={!sel.unsaved.rows && !sel.unsaved.groups}
          onExport={exportGrid}
        />
      }
    >
      {sel.mode === 'grid' ? (
        <MonthlySummaryGrid model={model} month={month} basis={basis} />
      ) : (
        <SpendingList
          charges={sel.groupBy === 'fixedFlexible' ? chargesState(model) : null}
          unsaved={sel.unsaved}
          rows={sel.rows}
          ordered={sel.ordered}
          selectedKey={sel.selectedKey}
          onSelect={sel.setSelectedKey}
        />
      )}
    </Card>
  )
}

function SpendingList({
  charges,
  unsaved,
  rows,
  ordered,
  selectedKey,
  onSelect,
}: {
  /** Set while the recurring charges are fetched or failed and the rows split fixed from flexible without them. */
  charges: ChargesState
  unsaved: SpendingUnsaved
  rows: SpendingGroupRow[]
  ordered: SpendingGroupRow[]
  selectedKey: string | null
  onSelect: (key: string | null) => void
}) {
  return (
    <>
      {!unsaved.groups && <p className={styles.listHint}>Tap a row to see more.</p>}
      <ChargesLine state={unsaved.groups ? null : charges} />
      {unsaved.groups ? (
        <NeedsLine>{UNSAVED_WORDS.groups}</NeedsLine>
      ) : rows.length === 0 ? (
        <EmptyState>No spending recorded for this month and grouping.</EmptyState>
      ) : (
        <>
          {unsaved.rows && <NeedsLine>{UNSAVED_WORDS.items}</NeedsLine>}
          {unsaved.changes && <NeedsLine>{UNSAVED_WORDS.changes}</NeedsLine>}
          {ordered.map((row) => (
            <SpendingRow
              key={row.key}
              row={row}
              selected={row.key === selectedKey}
              onSelect={(key) => onSelect(key === selectedKey ? null : key)}
              counted={!unsaved.rows}
              compared={!unsaved.changes}
            />
          ))}
        </>
      )}
    </>
  )
}
