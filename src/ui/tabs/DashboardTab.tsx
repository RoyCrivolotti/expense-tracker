import { useMemo, useState } from 'react'
import type { ExpenseModel } from '../expenseModel'
import { sumsOf } from '../modelSums'
import type { ExpenseActions } from '../actions'
import type { BudgetHealth } from '#src/engine/index.ts'
import { computeBudgetHealth, computeMonthlyTotals } from '#src/engine/index.ts'
import { Card, EmptyState, Kpi, SectionTitle } from '../components/primitives'
import { SegmentedControl } from '../components/SegmentedControl'
import { BudgetBar } from '../components/BudgetBar'
import { GoalsCard } from '../components/GoalsCard'
import { CardStatementsCard } from '../components/CardStatementsCard'
import { DashboardRecentActivity } from './DashboardRecentActivity'
import { DashboardGettingStarted } from '../tips/GettingStartedCard'
import { ReviewCardSlot } from '../capture/ReviewCardSlot'
import { MonthOpening } from './monthOpening/MonthOpening'
import { useDashboardColumns, useDashboardOpening } from './useDashboardColumns'
import { DashboardSections } from './DashboardSections'
import styles from './tabs.module.css'

import type { TabId } from '../nav/navItems'

interface DashboardTabProps {
  model: ExpenseModel
  month: string
  actions?: ExpenseActions | undefined
  onNavigate?: (tab: TabId) => void
  /** Opens Goals on Progress with the check-in form up. */
  onLogCheckin?: () => void
  /** Opens Settings on Data, from the Getting started card. */
  onOpenImport?: () => void
}

type BudgetSort = 'size' | 'order' | 'overbudget'

const BUDGET_SORTS: { value: BudgetSort; label: string }[] = [
  { value: 'size', label: 'Budget size' },
  { value: 'order', label: 'Category order' },
  { value: 'overbudget', label: 'Most over' },
]

function budgetComparator(
  sort: BudgetSort,
  order: Map<number, number>,
) {
  const ord = (b: BudgetHealth) => order.get(b.categoryId) ?? Number.MAX_SAFE_INTEGER
  return (
    a: BudgetHealth,
    b: BudgetHealth,
  ): number => {
    if (sort === 'order') return ord(a) - ord(b)
    if (sort === 'overbudget') return b.ratio - a.ratio || b.budgetCents - a.budgetCents
    return b.budgetCents - a.budgetCents || ord(a) - ord(b)
  }
}

function BudgetsSection({
  budgets,
  icons,
  sort,
  onSort,
  onOpenSettings,
}: {
  budgets: BudgetHealth[]
  icons: Map<number, string | undefined>
  sort: BudgetSort
  onSort: (sort: BudgetSort) => void
  onOpenSettings?: () => void
}) {
  return (
    <>
      <div className={styles.sectionHeader}>
        <SectionTitle>Budgets</SectionTitle>
        {budgets.length > 0 && (
          <SegmentedControl options={BUDGET_SORTS} value={sort} onChange={onSort} ariaLabel="Sort budgets" />
        )}
      </div>
      <Card>
        {budgets.length === 0 ? (
          <EmptyState actionLabel={onOpenSettings ? 'Set budgets in Settings' : undefined} onAction={onOpenSettings}>
            No budgeted categories yet.
          </EmptyState>
        ) : (
          budgets.map((b) => (
            <BudgetBar
              key={b.categoryId}
              name={b.name}
              icon={icons.get(b.categoryId)}
              actualCents={b.actualCents}
              budgetCents={b.budgetCents}
              ratio={b.ratio}
              status={b.status}
            />
          ))
        )}
      </Card>
    </>
  )
}

export function DashboardTab({ model, month, actions, onNavigate, onLogCheckin, onOpenImport }: DashboardTabProps) {
  const { dataset } = model
  const sums = sumsOf(model)
  const [budgetSort, setBudgetSort] = useState<BudgetSort>('size')

  const totals = useMemo(
    () => computeMonthlyTotals(sums.transactions, { includeForecast: true }).get(month),
    [sums, month],
  )
  const budgets = useMemo(() => {
    const order = new Map(dataset.categories.map((c) => [c.id, c.sortOrder]))
    return computeBudgetHealth(sums.transactions, dataset.categories, month, {
      includeForecast: true,
    })
      .filter((b) => b.budgetCents > 0)
      .sort(budgetComparator(budgetSort, order))
  }, [dataset, sums, month, budgetSort])
  const categoryIcons = useMemo(() => new Map(dataset.categories.map((c) => [c.id, c.icon])), [dataset.categories])

  const opening = useDashboardOpening()
  const figures = opening ? (
    <MonthOpening totals={totals} model={model} month={month} />
  ) : (
    <Card className={styles.kpiGrid}>
      <Kpi label="Income" cents={totals?.incomeCents ?? 0} type="income" />
      <Kpi label="Expenses" cents={totals?.expensesCents ?? 0} type="expense" />
      <Kpi label="Net saving" cents={totals?.netSavingCents ?? 0} signed />
      <Kpi label="Invested" cents={totals?.investmentsCents ?? 0} type="investment" />
    </Card>
  )
  const statements = <CardStatementsCard dataset={sums} month={month} actions={actions} />
  const budgetSection = (
    <BudgetsSection
      budgets={budgets}
      icons={categoryIcons}
      sort={budgetSort}
      onSort={setBudgetSort}
      onOpenSettings={() => onNavigate?.('settings')}
    />
  )
  const goals = (
    <GoalsCard
      dataset={sums}
      onOpenGoals={() => onNavigate?.('goals')}
      onLogCheckin={actions && onLogCheckin ? onLogCheckin : undefined}
    />
  )
  const columns = useDashboardColumns()
  // A narrower column gives a description less room than the single column: two lines there rather than one.
  const recent = <DashboardRecentActivity model={model} month={month} actions={actions} wrapDescriptions={columns} />

  return (
    <div className={styles.stack}>
      <ReviewCardSlot />
      <DashboardGettingStarted model={model} actions={actions} onOpenImport={onOpenImport} />
      <DashboardSections columns={columns} sections={{ figures, statements, budgets: budgetSection, goals, recent }} />
    </div>
  )
}
