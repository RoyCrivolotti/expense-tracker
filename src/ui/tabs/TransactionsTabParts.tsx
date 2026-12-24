import type { ReactNode } from 'react'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import type { StatementPaymentRow } from '#src/engine/index.ts'
import { TransactionList } from '../components/TransactionList'
import { ListStats } from './ListStats'
import { TxnFilters } from './TxnFilters'
import { UpcomingSlot } from './UpcomingSlot'
import type { UpcomingNarrowing } from './UpcomingGroup'
import type { useTransactionsTabState } from './useTransactionsTabState'
import { dayHeaderSeed } from './dayHeaderSeed'

export type TabState = ReturnType<typeof useTransactionsTabState>

/**
 * The charges due now, as the list's first group. A search shows those it matches, as it shows the payments it matches;
 * other filters leave them out with a line saying so, since a charge, not being a payment yet, matches none of them.
 */
export function UpcomingInList({
  model,
  month,
  actions,
  state,
}: {
  model: ExpenseModel
  month: string
  actions: ExpenseActions
  state: TabState
}) {
  const narrowing: UpcomingNarrowing =
    state.secondaryFilterCount > 0
      ? 'filtered'
      : state.filter.query
        ? { query: state.filter.query, amount: state.filter.queryAmount }
        : null
  return <UpcomingSlot model={model} month={month} onAdd={actions.onAdd} group={{ swipe: state.isMobile, narrowing }} />
}

export function FiltersBar({
  model,
  state,
  onLockedPress,
  shortcuts,
}: {
  model: ExpenseModel
  state: TabState
  onLockedPress: () => void
  shortcuts?: ReactNode
}) {
  return (
    <TxnFilters
      categories={model.dataset.categories}
      accounts={model.dataset.accounts}
      flags={model.dataset.flags}
      labels={model.dataset.labels}
      query={state.query}
      status={state.status}
      categoryId={state.categoryId}
      accountId={state.accountId}
      flagId={state.flagId}
      labelIds={state.labelIds}
      txnType={state.txnType}
      amountMin={state.amountMin}
      amountMax={state.amountMax}
      amountMinCents={state.amountMinCents}
      amountMaxCents={state.amountMaxCents}
      dateScope={state.dateScope}
      customDateFrom={state.customDateFrom}
      customDateTo={state.customDateTo}
      selectMode={state.selectMode}
      selectBusy={state.busy}
      canSelect={state.canDelete}
      secondaryFilterCount={state.secondaryFilterCount}
      hasActiveFilters={state.hasActiveFilters}
      shortcuts={shortcuts}
      summary={
        <ListStats count={state.count} capped={state.capped} totalCents={state.totalCents} stale={state.totalsStale} />
      }
      onClearFilters={state.clearFilters}
      onQuery={state.setQuery}
      onCategory={state.setCategoryId}
      onAccount={state.setAccountId}
      onFlag={state.setFlagId}
      onLabelIds={state.setLabelIds}
      onStatus={state.setStatus}
      onTxnType={state.setTxnType}
      onAmountMin={state.setAmountMin}
      onAmountMax={state.setAmountMax}
      onDateScope={state.setDateScope}
      onCustomDateFrom={state.setCustomDateFrom}
      onCustomDateTo={state.setCustomDateTo}
      onToggleSelectMode={state.toggleSelectMode}
      onLockedPress={onLockedPress}
    />
  )
}

interface ResultsProps {
  model: ExpenseModel
  month: string
  actions: ExpenseActions | undefined
  state: TabState
  onEditStatement: (row: StatementPaymentRow) => void
}

export function ResultsList({ model, month, actions, state, onEditStatement }: ResultsProps) {
  return (
    <TransactionList
      rows={state.listRows}
      loading={state.loading}
      emptyState={state.failed}
      accountEmpty={model.months.length === 0}
      canAdd={Boolean(actions)}
      lookup={model.lookup}
      {...(state.dateScope === 'budgetMonth' ? { listMonth: month } : {})}
      selectMode={state.selectMode}
      selectedIds={state.selected}
      swipeDelete={state.isMobile && state.canDelete && !state.selectMode}
      {...(state.hasActiveFilters ? { onClearFilters: state.clearFilters } : {})}
      {...(actions ? { onSelect: actions.onEdit, onDuplicate: actions.onDuplicate } : {})}
      onToggleSelect={state.toggleSelected}
      onToggleDate={state.toggleDate}
      {...(actions
        ? {
            onAddForDate: (date) => actions.onAdd(dayHeaderSeed(model, month, state.dateScope, date)),
            onDelete: actions.deleteTransaction,
            onLongPressSelect: state.enterAndSelect,
            onEditStatementPayment: onEditStatement,
          }
        : {})}
    />
  )
}
