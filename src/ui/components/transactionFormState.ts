import type { Transaction, TxnType } from '#src/types.ts'
import { resolveDefaultAccountId } from '#src/data/defaultAccount.ts'
import { resolveInvestmentCategoryId } from '#src/data/investmentCategory.ts'
import { recommendedBudgetMonth } from '#src/engine/status.ts'
import { formatMoneyInput, type MoneyFormat } from '#src/engine/money.ts'
import type { ExpenseModel } from '../useExpenseData'
import type { TransactionSeed } from '../actions'

export interface FormFields {
  type: TxnType
  /**
   * Money taken back out of the portfolio rather than put in: a sale to cash, a dividend
   * paid out. Only meaningful with `type: 'investment'`; stored as a negative amount.
   */
  outflow: boolean
  amount: string
  description: string
  categoryId: number
  accountId: number
  date: string
  budgetMonth: string
  notes: string
  /** null = no flag. Kept out of the string-y fields since it is an id. */
  flagId: number | null
  /** Saved separately from the rest of the form — see TransactionForm's submit. */
  labelIds: number[]
}

export type Setter = <K extends keyof FormFields>(
  key: K,
  value: FormFields[K],
) => void

/** Today's date in the user's local calendar (not UTC — `toISOString` can read
 * as yesterday for part of the day in a positive-UTC-offset timezone). */
export function todayIso(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Budget month to offer a new transaction dated `date`: the date rule, unless that month is settled. */
export function suggestBudgetMonth(
  model: ExpenseModel,
  date: string,
): string {
  const { dataset } = model
  return recommendedBudgetMonth(date, todayIso(), dataset.settings.budgetRolloverDay, dataset)
}

/** What changing the date does: for a new transaction the budget month follows it, an edit keeps the month it has. */
export function dateChanger(
  model: ExpenseModel,
  editing: Transaction | null,
  set: Setter,
) {
  return (date: string) => {
    set('date', date)
    if (!editing) set('budgetMonth', suggestBudgetMonth(model, date))
  }
}

function defaultFields(model: ExpenseModel): FormFields {
  const { categories, accounts } = model.dataset
  const today = todayIso()
  return {
    type: 'expense',
    outflow: false,
    amount: '',
    description: '',
    // Prefer an active category so a brand-new transaction never opens already
    // pointed at an archived one; fall back to any category if none are active.
    categoryId: categories.find((c) => c.active)?.id ?? categories[0]?.id ?? 0,
    accountId: resolveDefaultAccountId(accounts, model.dataset.settings),
    date: today,
    budgetMonth: suggestBudgetMonth(model, today),
    notes: '',
    flagId: null,
    labelIds: [],
  }
}

function applySeed(
  defaults: FormFields,
  seed: TransactionSeed,
  format: MoneyFormat,
): FormFields {
  return {
    ...defaults,
    ...(seed.type != null ? { type: seed.type } : {}),
    ...(seed.amountCents != null
      ? { amount: formatMoneyInput(Math.abs(seed.amountCents), format), outflow: isOutflow(seed) }
      : {}),
    ...(seed.description != null ? { description: seed.description } : {}),
    ...(seed.categoryId != null ? { categoryId: seed.categoryId } : {}),
    ...(seed.accountId != null ? { accountId: seed.accountId } : {}),
    ...(seed.date != null ? { date: seed.date } : {}),
    ...(seed.budgetMonth != null ? { budgetMonth: seed.budgetMonth } : {}),
    notes: '',
    // A seeded transaction never inherits a flag. Duplicate is the main caller,
    // and a copy of a claimed expense is not itself claimed.
    flagId: null,
  }
}

/** A negative investment is money that came back out; the form shows its size and a direction. */
function isOutflow(txn: { type?: TxnType | undefined; amountCents?: number | undefined }): boolean {
  return txn.type === 'investment' && (txn.amountCents ?? 0) < 0
}

/** Seed the form from an existing transaction, a recurring suggestion, or sensible defaults. */
export function initialFields(
  editing: Transaction | null,
  model: ExpenseModel,
  format: MoneyFormat,
  seed?: TransactionSeed,
): FormFields {
  return lockInvestmentCategory(startingFields(editing, model, format, seed), model)
}

/**
 * An investment is filed under the investments category whichever way the money moves,
 * so a row that opens as one, or turns into one, takes that category over its own.
 */
export function lockInvestmentCategory(
  fields: FormFields,
  model: ExpenseModel,
): FormFields {
  if (fields.type !== 'investment') return fields
  const locked = resolveInvestmentCategoryId(model.dataset.categories, model.dataset.settings)
  return locked === null ? fields : { ...fields, categoryId: locked }
}

function startingFields(
  editing: Transaction | null,
  model: ExpenseModel,
  format: MoneyFormat,
  seed?: TransactionSeed,
): FormFields {
  if (editing) {
    return {
      type: editing.type,
      outflow: isOutflow(editing),
      amount: formatMoneyInput(Math.abs(editing.amountCents), format),
      description: editing.description,
      categoryId: editing.categoryId,
      accountId: editing.accountId,
      date: editing.date,
      budgetMonth: editing.budgetMonth,
      notes: editing.notes ?? '',
      flagId: editing.flagId ?? null,
      labelIds: editing.labelIds ?? [],
    }
  }
  const defaults = defaultFields(model)
  return seed ? applySeed(defaults, seed, format) : defaults
}
