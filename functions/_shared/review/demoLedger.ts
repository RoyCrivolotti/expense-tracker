/**
 * The ledger Apple's reviewer finds: the rows of `fixtures/demo-expenses.csv` and nothing else, written for one owner.
 * The file's months are moved together so that its last one is the month it is now, and a row dated after today is
 * left out, so the screens open on a month with something in it however long after the file the review comes.
 *
 * It is written in one batch whose first statement refuses to go on when the owner already has a category: a ledger is
 * filled once, and of two sign-ins that arrive at once one fills it. Ids are the database's own; every reference is
 * found by name inside the batch, since the file's names are unique.
 */
import { parseWorkbookCsv } from '#src/domain/data/parseWorkbookCsv.ts'
import { DEFAULT_BUDGET_ROLLOVER_DAY, monthsBetweenBudget, shiftBudgetMonth } from '#src/domain/engine/dates.ts'
import { normalizeMilestones } from '#src/domain/engine/milestones.ts'
import { normalizeDesc } from '#src/domain/engine/recurringDetect.ts'
import type { ExpenseDataset } from '#src/domain/types.ts'
import { guardSql, isGuardFailure } from '../batchGuard'
import { bumpRevision, serverBudgetMonth } from '../dbRevision'
import { DEMO_FIXTURE_TEXT } from './demoFixtureText'

/** `date` moved `months` months, on the same day or the last day of a shorter month. */
function shiftDate(
  date: string,
  months: number,
): string {
  const month = shiftBudgetMonth(date.slice(0, 7), months)
  const [year, m] = month.split('-').map(Number) as [number, number]
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate()
  const day = Math.min(Number(date.slice(8, 10)), lastDay)
  return `${month}-${String(day).padStart(2, '0')}`
}

/** The file's rows, moved so its newest budget month is the one `now` falls in, without any row dated after today. */
export function demoDataset(now: Date): ExpenseDataset {
  const parsed = parseWorkbookCsv(DEMO_FIXTURE_TEXT)
  const newest = parsed.transactions.reduce((max, t) => (t.budgetMonth > max ? t.budgetMonth : max), '')
  const current = serverBudgetMonth(parsed.settings.budgetRolloverDay ?? DEFAULT_BUDGET_ROLLOVER_DAY, now)
  const months = monthsBetweenBudget(newest, current)
  const today = now.toISOString().slice(0, 10)
  return {
    ...parsed,
    transactions: parsed.transactions
      .map((t) => ({ ...t, date: shiftDate(t.date, months), budgetMonth: shiftBudgetMonth(t.budgetMonth, months) }))
      .filter((t) => t.date <= today),
    accountStatements: parsed.accountStatements.map((s) => ({
      ...s,
      yearMonth: shiftBudgetMonth(s.yearMonth, months),
    })),
    cashActuals: parsed.cashActuals.map((c) => ({ ...c, yearMonth: shiftBudgetMonth(c.yearMonth, months) })),
  }
}

const CATEGORY_ID = '(SELECT id FROM categories WHERE owner = ? AND name = ? ORDER BY id LIMIT 1)'
const ACCOUNT_ID = '(SELECT id FROM accounts WHERE owner = ? AND name = ? ORDER BY id LIMIT 1)'

function nameOf(
  items: readonly { id: number; name: string }[],
  id: number | null | undefined,
): string {
  const found = items.find((item) => item.id === id)
  if (!found) throw new Error(`demo ledger: the file names no row ${String(id)}`)
  return found.name
}

function referenceStatements(
  db: D1Database,
  owner: string,
  { categories, accounts, settings }: ExpenseDataset,
): D1PreparedStatement[] {
  return [
    ...categories.map((c) =>
      db
        .prepare(
          'INSERT INTO categories (owner, name, monthly_budget_cents, sort_order, icon, color, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(owner, c.name, c.monthlyBudgetCents, c.sortOrder, c.icon ?? null, c.color ?? null, c.active ? 1 : 0),
    ),
    ...accounts.map((a) =>
      db
        .prepare('INSERT INTO accounts (owner, name, kind, settlement, active) VALUES (?, ?, ?, ?, ?)')
        .bind(owner, a.name, a.kind, a.settlement, a.active ? 1 : 0),
    ),
    db
      .prepare(
        `INSERT INTO settings (owner, opening_cash_cents, opening_investment_cents, currency_code, number_locale,
                               budget_rollover_day, milestones)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        owner,
        settings.openingCashCents,
        settings.openingInvestmentCents,
        settings.currencyCode ?? null,
        settings.numberLocale ?? null,
        settings.budgetRolloverDay ?? null,
        settings.milestones ? JSON.stringify(normalizeMilestones(settings.milestones)) : null,
      ),
  ]
}

function ledgerStatements(
  db: D1Database,
  owner: string,
  { accounts, categories, accountStatements, transactions }: ExpenseDataset,
  at: string,
): D1PreparedStatement[] {
  return [
    ...accountStatements.map((s) =>
      db
        .prepare(
          `INSERT INTO account_statements (owner, account_id, year_month, paid, paid_on) VALUES (?, ${ACCOUNT_ID}, ?, ?, ?)`,
        )
        .bind(owner, owner, nameOf(accounts, s.accountId), s.yearMonth, s.paid ? 1 : 0, s.paidOn ?? null),
    ),
    ...transactions.map((t) =>
      db
        .prepare(
          `INSERT INTO transactions (owner, date, budget_month, description, description_norm, account_id, category_id,
                                     type, amount_cents, cancelled, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ${ACCOUNT_ID}, ${CATEGORY_ID}, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          owner,
          t.date,
          t.budgetMonth,
          t.description,
          normalizeDesc(t.description),
          owner,
          nameOf(accounts, t.accountId),
          owner,
          nameOf(categories, t.categoryId),
          t.type,
          t.amountCents,
          t.cancelled ? 1 : 0,
          t.notes ?? null,
          at,
          at,
        ),
    ),
  ]
}

/** The statements that write `dataset` as `owner`'s ledger, after a guard that holds only while they have none. */
export function demoLedgerStatements(
  db: D1Database,
  owner: string,
  dataset: ExpenseDataset,
  now: Date,
): D1PreparedStatement[] {
  return [
    db.prepare(guardSql('NOT EXISTS (SELECT 1 FROM categories WHERE owner = ?)')).bind(owner),
    ...referenceStatements(db, owner, dataset),
    ...ledgerStatements(db, owner, dataset, now.toISOString()),
  ]
}

/**
 * Fills `owner`'s ledger with the demo rows, once: false, and nothing written, when it holds a category already. Any
 * other failure is thrown, and leaves nothing either, so the next sign-in fills it.
 */
export async function fillDemoLedger(
  db: D1Database,
  owner: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    await db.batch(demoLedgerStatements(db, owner, demoDataset(now), now))
  } catch (error) {
    if (isGuardFailure(error)) return false
    throw error
  }
  await bumpRevision(db, owner)
  return true
}
