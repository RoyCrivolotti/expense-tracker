import { useMemo } from 'react'
import type { BulkTransactionPatch } from '#src/data/dataSource.ts'
import type { Transaction } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { BatchBar } from './BatchBar'
import { BatchDeleteConfirm } from './BatchDeleteConfirm'
import { BulkEditSheet } from './BulkEditSheet'
import { summarizeDescriptions } from './bulkEditFields'
import type { BarOverrides } from '../transactionListView'

interface SelectionState {
  selectMode: boolean
  selected: ReadonlySet<number>
  /** What the bar and the sheet count, when that is not `selected` (see `Selection`). */
  selectedCount?: number | undefined
  describable?: boolean | undefined
  bar?: BarOverrides | undefined
  selectMatching?: (() => void) | undefined
  hiddenCount: number
  busy: boolean
  pendingBatchDelete: boolean
  pendingBulkEdit: boolean
  toggleSelectMode: () => void
  selectAll: (ids: number[]) => void
  deselectAll: () => void
  requestBatchDelete: () => void
  cancelBatchDelete: () => void
  confirmBatchDelete: () => Promise<void>
  requestBulkEdit: () => void
  cancelBulkEdit: () => void
  confirmBulkEdit: (
    patch: BulkTransactionPatch,
    labelIdsToAdd: number[],
  ) => Promise<void>
}

interface TransactionsSelectFooterProps {
  actionsEnabled: boolean
  actions?: ExpenseActions | undefined
  selection: SelectionState
  visibleIds: number[]
  /** The rows on screen, which the chosen ones are among: what a rename says it replaces is read from them. */
  rows: readonly Pick<Transaction, 'id' | 'description'>[]
  model: ExpenseModel
  /** More rows match than the list holds. */
  partial?: boolean | undefined
}

interface BarShown {
  count: number
  total: number
  hiddenCount: number
  partial: boolean
  overrides: BarOverrides | undefined
}

/** The selection bar, drawn from the figures held while it leaves. */
function SelectBar({
  shown,
  selection,
  actionsEnabled,
  editOpen,
  visibleIds,
}: {
  shown: BarShown
  selection: SelectionState
  actionsEnabled: boolean
  editOpen: boolean
  visibleIds: number[]
}) {
  return (
    <BatchBar
      count={shown.count}
      totalCount={shown.total}
      hiddenCount={shown.hiddenCount}
      partial={shown.partial}
      selectAll={
        shown.overrides?.allLabel === undefined
          ? undefined
          : {
              label: shown.overrides.allLabel,
              onClick: shown.overrides.matching ? selection.selectMatching! : selection.deselectAll,
            }
      }
      note={shown.overrides?.note}
      deleteBlocked={shown.overrides?.deleteBlocked}
      busy={selection.busy}
      readOnly={!actionsEnabled}
      editOpen={editOpen}
      onCancel={selection.toggleSelectMode}
      onSelectAll={() => selection.selectAll(visibleIds)}
      onDeselectAll={selection.deselectAll}
      onEdit={selection.requestBulkEdit}
      onDelete={selection.requestBatchDelete}
    />
  )
}

/** The bulk edit sheet, drawn from the figures held while it leaves. */
function BulkEditSurface({
  shown,
  selection,
  model,
  actions,
}: {
  shown: { count: number; hiddenCount: number; descriptions: ReturnType<typeof summarizeDescriptions> }
  selection: SelectionState
  model: ExpenseModel
  actions: ExpenseActions | undefined
}) {
  return (
    <BulkEditSheet
      count={shown.count}
      hiddenCount={shown.hiddenCount}
      currentDescriptions={shown.descriptions}
      model={model}
      actions={actions}
      busy={selection.busy}
      onApply={(patch, labelIdsToAdd) => void selection.confirmBulkEdit(patch, labelIdsToAdd)}
      onCancel={selection.cancelBulkEdit}
    />
  )
}

/** What the question before a delete says, or null while nothing asks it. */
function useDeleting(
  actionsEnabled: boolean,
  { pendingBatchDelete, hiddenCount, selected, selectedCount }: SelectionState,
  { lookup }: ExpenseModel,
) {
  const count = selectedCount ?? selected.size
  return useMemo(
    () =>
      actionsEnabled && pendingBatchDelete ? { count, hiddenCount, planCount: lookup.plansEmptiedBy(selected) } : null,
    [actionsEnabled, pendingBatchDelete, count, hiddenCount, lookup, selected],
  )
}

export function TransactionsSelectFooter({
  actionsEnabled,
  actions,
  selection,
  visibleIds,
  rows,
  model,
  partial,
}: TransactionsSelectFooterProps) {
  const { selectMode, pendingBulkEdit, hiddenCount } = selection
  const count = selection.selectedCount ?? selection.selected.size
  const total = visibleIds.length
  const overrides = selection.bar
  // What each surface shows is held while it leaves. Deleting clears the selection, and
  // without this the words "3 selected" would change to "0 selected" as the bar slid away.
  const bar = useMemo(
    () => (selectMode ? { count, total, hiddenCount, partial: partial ?? false, overrides } : null),
    [selectMode, count, total, hiddenCount, partial, overrides],
  )
  const deleting = useDeleting(actionsEnabled, selection, model)
  const describable = selection.describable !== false
  const editing = useMemo(
    () =>
      actionsEnabled && pendingBulkEdit
        ? { count, hiddenCount, descriptions: describable ? summarizeDescriptions(rows, selection.selected) : [] }
        : null,
    [actionsEnabled, pendingBulkEdit, count, hiddenCount, describable, rows, selection.selected],
  )
  return (
    <>
      {/* Shown even without write access: going offline mid-selection must still leave a
          way out, since select mode and its locks stay on. */}
      <PresenceValue value={bar} exitMs={EXIT_MS.bar}>
        {(shown) => (
          <SelectBar
            shown={shown}
            selection={selection}
            actionsEnabled={actionsEnabled}
            editOpen={pendingBulkEdit}
            visibleIds={visibleIds}
          />
        )}
      </PresenceValue>
      <PresenceValue value={deleting} exitMs={EXIT_MS.sheet}>
        {(shown) => (
          <BatchDeleteConfirm
            count={shown.count}
            hiddenCount={shown.hiddenCount}
            planCount={shown.planCount}
            onConfirm={() => void selection.confirmBatchDelete()}
            onCancel={selection.cancelBatchDelete}
          />
        )}
      </PresenceValue>
      <PresenceValue value={editing} exitMs={EXIT_MS.sheet}>
        {(shown) => <BulkEditSurface shown={shown} selection={selection} model={model} actions={actions} />}
      </PresenceValue>
    </>
  )
}
