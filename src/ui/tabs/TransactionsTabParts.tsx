import type { ReactNode } from 'react'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import type { StatementPaymentRow } from '#src/engine/index.ts'
import { TransactionList } from '../components/TransactionList'
import { ListStats } from './ListStats'
import { TxnFilters } from './TxnFilters'
import { UpcomingSlot } from './UpcomingSlot'
import { TransactionsTips } from '../tips/TransactionsTips'
import type { useTransactionsTabState } from './useTransactionsTabState'
import { dayHeaderSeed } from './dayHeaderSeed'

export type TabState = ReturnType<typeof useTransactionsTabState>

/** The tips and the Upcoming card above the filters. */
export function TransactionsCards({
  model,
  month,
  actions,
  phone,
}: {
  model: ExpenseModel
  month: string
  actions: ExpenseActions
  phone: boolean
}) {
  return (
    <>
      <TransactionsTips model={model} phone={phone} />
      <UpcomingSlot model={model} month={month} onAdd={actions.onAdd} />
    </>
  )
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
