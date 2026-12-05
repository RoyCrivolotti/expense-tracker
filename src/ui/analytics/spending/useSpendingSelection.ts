import { useMemo, useState } from 'react'
import type { AnalyticsBasis, SpendingGroupBy, SpendingSort } from '#src/engine/index.ts'
import { sortSpendingRows } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import type { SpendingMode } from './spendingMode'
import { spendingRows, spendingUnsaved } from './spendingModel'

/** Which grouping, view, sort and row are chosen, and the rows they give for the month. */
export function useSpendingSelection(
  model: ExpenseModel,
  month: string,
  basis: AnalyticsBasis,
  today: string,
  openMonth: string,
) {
  const [groupBy, setGroupBy] = useState<SpendingGroupBy>('category')
  const [mode, setMode] = useState<SpendingMode>('list')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  // A row open for one month would reappear on another month that happens to have it, so a
  // month change closes the detail (render-phase, pre-paint, as CashView does).
  const [selectedFor, setSelectedFor] = useState(month)
  if (selectedFor !== month) {
    setSelectedFor(month)
    setSelectedKey(null)
  }

  const rows = useMemo(
    () => spendingRows(model, { month, basis, today, openMonth, groupBy }),
    [model, month, basis, today, openMonth, groupBy],
  )
  const [sortBy, setSortBy] = useState<SpendingSort>('amount')
  const unsaved = useMemo(
    () => spendingUnsaved(model, { month, groupBy, today, openMonth }),
    [model, month, groupBy, today, openMonth],
  )
  // Offline, a month without its rows has no item counts to sort by: its rows stay in order of amount.
  const ordered = useMemo(() => sortSpendingRows(rows, unsaved.rows ? 'amount' : sortBy), [rows, sortBy, unsaved.rows])
  // Offline, a grouping whose rows are not saved shows none, so none can be open either.
  const selected = unsaved.groups ? null : (rows.find((r) => r.key === selectedKey) ?? null)
  const changeGroupBy = (next: SpendingGroupBy) => {
    setGroupBy(next)
    setSelectedKey(null)
  }

  return {
    groupBy,
    mode,
    setMode,
    sortBy,
    setSortBy,
    selectedKey,
    setSelectedKey,
    rows,
    ordered,
    selected,
    unsaved,
    changeGroupBy,
  }
}
