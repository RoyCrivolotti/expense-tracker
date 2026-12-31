import type { SpendingSort } from '#src/engine/index.ts'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { MODE_OPTIONS, SORT_OPTIONS, type SpendingMode } from './spendingMode'
import styles from './spending.module.css'

interface Props {
  mode: SpendingMode
  onMode: (next: SpendingMode) => void
  sortBy: SpendingSort
  onSort: (next: SpendingSort) => void
  /** False while the item counts are not known (offline, a month whose rows are not saved): there is nothing to sort by. */
  sortable?: boolean
  onExport: () => void
}

/** What changes the Spending card: list or grid, the sort for the list, the CSV export for the grid. */
export function SpendingControls({ mode, onMode, sortBy, onSort, sortable = true, onExport }: Props) {
  return (
    <div className={styles.controls}>
      <SegmentedControl options={MODE_OPTIONS} value={mode} onChange={onMode} ariaLabel="Spending mode" layout="card" />
      {/* The grid is categories-only, so a sort over it would lie. */}
      {mode === 'list' && sortable && (
        <SegmentedControl
          options={SORT_OPTIONS}
          value={sortBy}
          onChange={onSort}
          ariaLabel="Sort spending"
          layout="card"
        />
      )}
      {mode === 'grid' && (
        <button type="button" className={styles.exportBtn} onClick={onExport}>
          Export CSV
        </button>
      )}
    </div>
  )
}
