import { useState } from 'react'
import type { GoalScenario, Milestone, Transaction, WealthAccount, WealthCheckin } from '#src/types.ts'
import type { ExpenseActions } from '#src/ui/actions.ts'
import { latestCheckin, type PlanFromToday } from '#src/engine/index.ts'
import { EmptyState } from '#src/ui/components/primitives.tsx'
import { WealthSummaryCard } from './WealthSummaryCard'
import { ReachedMilestones } from './ReachedMilestones'
import { CheckinFormSheet } from './CheckinFormSheet'
import { CheckinList } from './CheckinList'
import { CheckinHistoryChart } from './charts/CheckinHistoryChart'
import { NetWorthHistoryChart } from './charts/NetWorthHistoryChart'
import styles from './progress.module.css'
import goalStyles from './goals.module.css'

interface Props {
  accounts: WealthAccount[]
  checkins: WealthCheckin[]
  /** For the measured return: investment transactions are the contributions. */
  transactions?: Transaction[]
  /** For the pace and the cash reserve, which only add amounts; the transactions when absent. */
  sumTransactions?: Transaction[] | undefined
  milestones: Milestone[]
  /** amountCents -> date first observed at or above, from check-in history. */
  reached: Map<number, string>
  plan: GoalScenario | null
  /** The plan restarted from the latest check-in, for dating milestones from where you are. */
  fromToday?: PlanFromToday | null | undefined
  actions: ExpenseActions | undefined
  canWrite: boolean
  /** Takes the user to the Assumptions view, where accounts are named. */
  onOpenAssumptions?: (() => void) | undefined
  /** Start with the check-in form open, as the dashboard's nudge asks. */
  openCheckinForm?: boolean
  /** The emergency-fund target from Assumptions; 0 means none. */
  cashReserveMonths?: number
  /** The budget month still under way, left out of the cash reserve's spending average. */
  openBudgetMonth?: string | undefined
  /**
   * Re-baselines the plan from the latest check-in. Owned by the tab, which also holds
   * the editor's draft of that plan and must keep it in step with the write.
   */
  onRebaseline?: (() => void) | undefined
}

export function ProgressView({
  accounts,
  checkins,
  transactions = [],
  sumTransactions,
  milestones,
  reached,
  plan,
  fromToday,
  actions,
  canWrite,
  onOpenAssumptions,
  openCheckinForm = false,
  cashReserveMonths = 0,
  openBudgetMonth,
  onRebaseline,
}: Props) {
  const latest = latestCheckin(checkins)

  return (
    <div className={styles.progressStack}>
      <WealthSummaryCard
        checkins={checkins}
        accounts={accounts}
        plan={plan}
        transactions={transactions}
        sumTransactions={sumTransactions}
        cashReserveMonths={cashReserveMonths}
        openBudgetMonth={openBudgetMonth}
        onRebaseline={canWrite ? onRebaseline : undefined}
      />

      <NetWorthHistoryChart checkins={checkins} accounts={accounts} />

      <CheckinHistoryChart checkins={checkins} accounts={accounts} plan={plan} />

      <ReachedMilestones
        milestones={milestones}
        reached={reached}
        plan={plan}
        latestCheckin={latest}
        fromToday={fromToday}
      />

      <CheckinSection
        checkins={checkins}
        accounts={accounts}
        plan={plan}
        latest={latest}
        canWrite={canWrite}
        actions={actions}
        onOpenAssumptions={onOpenAssumptions}
        openCheckinForm={openCheckinForm}
      />
    </div>
  )
}

/** The history of check-ins, with the button that logs one and the form it opens. */
function CheckinSection({
  checkins,
  accounts,
  plan,
  latest,
  canWrite,
  actions,
  onOpenAssumptions,
  openCheckinForm,
}: Pick<Props, 'checkins' | 'accounts' | 'plan' | 'canWrite' | 'actions' | 'onOpenAssumptions'> & {
  latest: ReturnType<typeof latestCheckin>
  openCheckinForm: boolean
}) {
  const [showCheckinForm, setShowCheckinForm] = useState(openCheckinForm)
  // A check-in records a balance per account, so with none there is nothing to log yet.
  const hasAccounts = accounts.some((a) => !a.archived)
  const canLog = canWrite && actions && hasAccounts

  return (
    <>
      {canWrite && actions && !hasAccounts ? (
        <EmptyState firstTime actionLabel="Set up accounts" onAction={onOpenAssumptions}>
          Name the accounts you track before logging a check-in.
        </EmptyState>
      ) : null}

      {canLog && showCheckinForm ? (
        <CheckinFormSheet
          accounts={accounts}
          previous={latest}
          actions={actions}
          onDone={() => setShowCheckinForm(false)}
        />
      ) : null}

      <CheckinList
        checkins={checkins}
        accounts={accounts}
        plan={plan}
        canWrite={canWrite}
        actions={actions}
        control={
          canLog && !showCheckinForm ? (
            <button className={goalStyles.btn} onClick={() => setShowCheckinForm(true)}>
              + Log check-in
            </button>
          ) : null
        }
      />
    </>
  )
}
