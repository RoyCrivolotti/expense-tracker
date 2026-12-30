import type { NewTransaction } from '#src/data/dataSource.ts'
import type { ExpenseModel } from '../expenseModel'
import type { ReviewView } from './reviewFields'

/**
 * A payment whose add got no answer, as it was sent: the row shows that, and its one button sends that again, whatever
 * the list would make of the payment now. Nothing is in question, since nothing else may be sent for it.
 */
export function asSent(
  view: ReviewView,
  sent: NewTransaction,
  model: ExpenseModel,
): ReviewView {
  const { type, amountCents, description, categoryId, accountId, date, budgetMonth } = sent
  return {
    ...view,
    type,
    amountCents: Math.abs(amountCents),
    description,
    unnamed: description === '',
    categoryId,
    categoryName: model.lookup.categoryName(categoryId),
    accountId,
    accountName: model.lookup.accountName(accountId),
    date,
    budgetMonth,
    askCard: null,
    edgeDays: [],
    edgeMonth: null,
    reasons: [],
    oneTap: true,
    hint: null,
    hintAccount: null,
    usualCents: null,
    names: null,
    cardBill: { kind: 'none' },
  }
}

/**
 * The transaction one tap adds: what was sent already, when that got no answer. Null unless one tap is allowed, so a
 * caller cannot add a payment in doubt.
 */
export function transactionOf(view: ReviewView): NewTransaction | null {
  const { type, amountCents, accountId, categoryId } = view
  if (view.rec.sent) return view.rec.sent
  if (
    !view.oneTap ||
    type === null ||
    type === 'investment' ||
    type === 'refund' ||
    amountCents === null ||
    accountId === null ||
    categoryId === null
  )
    return null
  return {
    date: view.date,
    budgetMonth: view.budgetMonth,
    description: view.description,
    accountId,
    categoryId,
    type,
    amountCents,
    cancelled: false,
    flagId: null,
  }
}
