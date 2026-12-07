/**
 * The demo ledger's reference rows: what the fixture holds (categories, accounts, settings) and invented extensions
 * (statements, cash counts, labels, flags, plans).
 */
import type { parseWorkbookCsv } from '#src/domain/data/parseWorkbookCsv.ts'
import { day, shiftMonth, stamp } from './calendar'
import { ACCOUNT, CATEGORY, FLAG, LABEL, type Row } from './model'
import type { Plan } from './features'

type Parsed = ReturnType<typeof parseWorkbookCsv>

const EXTRA_CATEGORIES: Array<[id: number, name: string, budget: number, icon: string, color: string]> = [
  [CATEGORY.housing, 'Housing', 95000, '🏠', '#8b5cf6'],
  [CATEGORY.shopping, 'Shopping', 15000, '🛍️', '#ec4899'],
  [CATEGORY.travel, 'Travel', 20000, '✈️', '#0ea5e9'],
  [CATEGORY.income, 'Salary', 0, '💼', '#22c55e'],
  [CATEGORY.investments, 'Investments', 0, '📈', '#14b8a6'],
]

export function categoriesAndAccounts(
  owner: string,
  parsed: Parsed,
): { categories: Row[]; accounts: Row[] } {
  const categories: Row[] = [
    ...parsed.categories.map((c) => ({
      id: c.id,
      owner,
      name: c.name,
      monthly_budget_cents: c.monthlyBudgetCents,
      sort_order: c.id === CATEGORY.other ? 99 : c.sortOrder,
      icon: c.icon ?? null,
      color: c.color ?? null,
      active: c.active ? 1 : 0,
    })),
    ...EXTRA_CATEGORIES.map(([id, name, budget, icon, color], i) => ({
      id,
      owner,
      name,
      monthly_budget_cents: budget,
      sort_order: 10 + i,
      icon,
      color,
      active: 1,
    })),
  ]
  const accounts: Row[] = [
    ...parsed.accounts.map((a) => ({
      id: a.id,
      owner,
      name: a.name,
      kind: a.kind,
      settlement: a.settlement,
      active: a.active ? 1 : 0,
    })),
    { id: ACCOUNT.everydayCard, owner, name: 'Everyday Card', kind: 'credit', settlement: 'deferred', active: 1 },
  ]
  return { categories, accounts }
}

export function labelsAndFlags(
  owner: string,
  first: string,
): { labels: Row[]; flags: Row[] } {
  const created = stamp(day(first, 1))
  const labels: Row[] = [
    [LABEL.trip, 'Summer trip', '#0ea5e9', 'Two weeks away'],
    [LABEL.homeOffice, 'Home office', '#a855f7', null],
    [LABEL.gifts, 'Gifts', '#f97316', null],
  ].map(([id, name, color, description], i) => ({
    id,
    owner,
    name,
    color,
    description,
    sort_order: i,
    active: 1,
    created_at: created,
  }))
  const flags: Row[] = [
    [FLAG.workTravel, 'Work travel', '#ef4444', 'Claim back from work', 1],
    [FLAG.taxDeductible, 'Tax deductible', '#eab308', null, 0],
  ].map(([id, name, color, description, reimbursable], i) => ({
    id,
    owner,
    name,
    color,
    description,
    sort_order: i,
    active: 1,
    created_at: created,
    reimbursable,
    auto_label_id: null,
  }))
  return { labels, flags }
}

/**
 * Card statements: every month before last is paid on the 5th of the next; last month the travel card is paid and the
 * everyday card is not; this month is open on both. A payment is never dated after `today`.
 */
export function statementRows(
  owner: string,
  months: readonly string[],
  today: string,
): Row[] {
  return [ACCOUNT.travelCard, ACCOUNT.everydayCard].flatMap((account) =>
    months.map((month, i) => {
      const back = months.length - 1 - i
      const paid = back >= 2 || (back === 1 && account === ACCOUNT.travelCard)
      return {
        owner,
        account_id: account,
        year_month: month,
        paid: paid ? 1 : 0,
        paid_on: paid ? [day(shiftMonth(month, 1), 5), today].sort()[0] : null,
      }
    }),
  )
}

export function cashActualRows(
  owner: string,
  months: readonly string[],
): Row[] {
  return months.slice(-4, -1).map((month, i) => ({
    owner,
    year_month: month,
    actual_cash_cents: 1_420_000 + i * 85_000,
    updated_at: stamp(day(shiftMonth(month, 1), 1)),
  }))
}

export function planRows(
  owner: string,
  plans: readonly Plan[],
): Row[] {
  return plans.map((p) => ({
    id: p.id,
    owner,
    description: p.description,
    total_count: p.total,
    amount_cents: p.cents,
    account_id: p.account,
    category_id: p.category,
    type: 'expense',
    anchor_budget_month: p.anchor,
    start_installment_index: 1,
    active: p.logged >= p.total ? 0 : 1,
    created_at: stamp(day(p.anchor, 1)),
    updated_at: stamp(day(p.anchor, 1)),
    due_day_of_month: p.dueDay,
  }))
}

export function settingsRow(
  owner: string,
  s: Parsed['settings'],
  milestones: unknown[],
): Row {
  return {
    owner,
    opening_cash_cents: s.openingCashCents,
    opening_investment_cents: s.openingInvestmentCents,
    default_account_id: ACCOUNT.everydayCard,
    currency_code: s.currencyCode ?? 'EUR',
    number_locale: s.numberLocale ?? 'de-DE',
    budget_rollover_day: 1,
    milestones: JSON.stringify(milestones),
    claimant_name: 'Alex Demo',
    cash_reserve_months: 3,
    investment_category_id: CATEGORY.investments,
    assumed_inflation: s.assumedInflation ?? 0.02,
    goal_levers: JSON.stringify(s.goalLevers ?? []),
    market_volatility: s.marketVolatility ?? 0.15,
    tips_seen: null,
  }
}
