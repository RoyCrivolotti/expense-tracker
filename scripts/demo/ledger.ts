/**
 * A made-up ledger for one owner, built from `fixtures/demo-expenses.csv` (its categories, accounts, merchants and
 * settings) and invented extensions of it, with every date placed relative to `today` so it never goes stale. Nothing
 * may come from anywhere but that file and the literals in this folder.
 *
 * Deterministic: amounts come from a seeded generator, so the same owner and `today` give the same rows.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseWorkbookCsv } from '#src/domain/data/parseWorkbookCsv.ts'
import { normalizeDesc } from '#src/domain/engine/recurringDetect.ts'
import { assertToday, generator, shiftMonth, stamp } from './calendar'
import { claim, planTxns, plans, specialRows } from './features'
import type { DemoLedger, Row, Txn } from './model'
import {
  cashActualRows,
  categoriesAndAccounts,
  labelsAndFlags,
  planRows,
  settingsRow,
  statementRows,
} from './reference'
import { reviewRows, wealthRows } from './goalsAndReview'
import { demoMilestones, scenarioRows } from './scenarios'
import { everyMonth } from './spending'

export type { Cell, DemoLedger, Row } from './model'
export { shiftMonth } from './calendar'

/** Budget months the ledger spans, the current one included: more than the 13 the app holds as rows. */
export const DEMO_MONTHS = 18

export interface DemoLedgerOptions {
  owner: string
  /** `YYYY-MM-DD`. The current budget month is this date's month. */
  today: string
  root?: string
}

function transactionRows(
  owner: string,
  txns: readonly Txn[],
): { transactions: Row[]; links: Row[] } {
  const transactions: Row[] = txns.map((t, i) => ({
    id: i + 1,
    owner,
    date: t.date,
    budget_month: t.budgetMonth ?? t.date.slice(0, 7),
    description: t.description,
    description_norm: normalizeDesc(t.description),
    account_id: t.account,
    category_id: t.category,
    type: t.type,
    amount_cents: t.cents,
    cancelled: t.cancelled ? 1 : 0,
    notes: t.notes ?? null,
    created_at: stamp(t.date),
    updated_at: stamp(t.date),
    plan_id: t.planId ?? null,
    installment_index: t.installmentIndex ?? null,
    flag_id: t.flagId ?? null,
    settled_by: t.settledBy ?? null,
    report_count: t.reportCount ?? null,
    report_covered_cents: t.reportCoveredCents ?? null,
  }))
  const pairs = txns.flatMap((t, i) => (t.labels ?? []).map((label) => [i + 1, label]))
  const links: Row[] = pairs.map(([txn, label], i) => ({ id: i + 1, transaction_id: txn ?? 0, label_id: label ?? 0 }))
  return { transactions, links }
}

/** Every transaction, oldest first, with the claim's payout last so the claimed rows can point at its id. */
function allTransactions(
  months: readonly string[],
  today: string,
): Txn[] {
  const current = today.slice(0, 7)
  const { expenses, payout } = claim(current)
  const txns = [
    ...everyMonth(months, today, generator(20_260_101)),
    ...specialRows(current),
    ...expenses,
    ...plans(current).flatMap(planTxns),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description))
  for (const t of expenses) t.settledBy = txns.length + 1
  return [...txns, payout]
}

export function buildDemoLedger({
  owner,
  today,
  root = join(import.meta.dirname, '..', '..'),
}: DemoLedgerOptions): DemoLedger {
  assertToday(today)
  if (!owner.includes('@')) throw new Error('owner must be an email address')
  const parsed = parseWorkbookCsv(readFileSync(join(root, 'fixtures/demo-expenses.csv'), 'utf8'))
  const current = today.slice(0, 7)
  const months = Array.from({ length: DEMO_MONTHS }, (_, i) => shiftMonth(current, i - (DEMO_MONTHS - 1)))
  const first = months[0] ?? current

  const { categories, accounts } = categoriesAndAccounts(owner, parsed)
  const { labels, flags } = labelsAndFlags(owner, first)
  const { transactions, links } = transactionRows(owner, allTransactions(months, today))
  const wealth = wealthRows(owner, months)
  return {
    tables: [
      { table: 'categories', rows: categories },
      { table: 'accounts', rows: accounts },
      { table: 'labels', rows: labels },
      { table: 'flags', rows: flags },
      { table: 'installment_plans', rows: planRows(owner, plans(current)) },
      { table: 'transactions', rows: transactions },
      { table: 'transaction_labels', rows: links },
      { table: 'account_statements', rows: statementRows(owner, months, today) },
      { table: 'cash_actuals', rows: cashActualRows(owner, months) },
      { table: 'settings', rows: [settingsRow(owner, parsed.settings, demoMilestones(today))] },
      { table: 'goal_scenarios', rows: scenarioRows(owner, first) },
      { table: 'wealth_accounts', rows: wealth.accounts },
      { table: 'wealth_checkins', rows: wealth.checkins },
      { table: 'wealth_checkin_entries', rows: wealth.entries },
      { table: 'recommendations', rows: reviewRows(owner, today) },
    ],
  }
}
