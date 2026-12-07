/**
 * Rows that each show one feature: an expense claim paid back and one still owed, a flag nobody pays back, a refund,
 * a cancelled charge, labels, and three instalment plans (running, finished, and due this month but not logged).
 */
import { day, shiftMonth } from './calendar'
import { ACCOUNT, CATEGORY, FLAG, LABEL, type Txn } from './model'

type Special = [back: number, d: number, description: string, account: number, category: number, cents: number]

const one = (
  current: string,
  [back, d, description, account, category, cents]: Special,
  extra: Partial<Txn> = {},
): Txn => ({
  date: day(shiftMonth(current, -back), d),
  description,
  account,
  category,
  type: 'expense',
  cents,
  ...extra,
})

/** The claimed rows and the payout that settled them; the payout's id is only known once every row has one. */
export function claim(current: string): { expenses: Txn[]; payout: Txn } {
  const expenses = (
    [
      [6, 4, 'Train to conference', ACCOUNT.travelCard, CATEGORY.travel, 8640],
      [6, 5, 'Conference hotel', ACCOUNT.travelCard, CATEGORY.travel, 24600],
      [6, 6, 'Client lunch', ACCOUNT.travelCard, CATEGORY.travel, 5230],
    ] satisfies Special[]
  ).map((s) => one(current, s, { flagId: FLAG.workTravel }))
  const total = expenses.reduce((sum, t) => sum + t.cents, 0)
  const payout = one(current, [5, 11, 'Expense claim payout', ACCOUNT.debit, CATEGORY.travel, total], {
    type: 'refund',
    reportCount: expenses.length,
    reportCoveredCents: total,
  })
  return { expenses, payout }
}

export function specialRows(current: string): Txn[] {
  const row = (
    s: Special,
    extra: Partial<Txn> = {},
  ) => one(current, s, extra)
  return [
    // Still owed: these stay on the Flagged card.
    row([1, 9, 'Taxi to client office', ACCOUNT.everydayCard, CATEGORY.transport, 2380], { flagId: FLAG.workTravel }),
    row([1, 10, 'Team dinner', ACCOUNT.everydayCard, CATEGORY.dining, 6150], { flagId: FLAG.workTravel }),
    row([3, 13, 'Desk chair', ACCOUNT.everydayCard, CATEGORY.shopping, 18900], {
      flagId: FLAG.taxDeductible,
      labels: [LABEL.homeOffice],
    }),
    row([8, 18, 'Monitor', ACCOUNT.everydayCard, CATEGORY.shopping, 21900], {
      flagId: FLAG.taxDeductible,
      labels: [LABEL.homeOffice],
    }),
    row([2, 6, 'Winter jacket', ACCOUNT.everydayCard, CATEGORY.shopping, 12900]),
    row([2, 15, 'Winter jacket return', ACCOUNT.everydayCard, CATEGORY.shopping, 12900], {
      type: 'refund',
      notes: 'Wrong size',
    }),
    row([7, 22, 'Concert tickets refund', ACCOUNT.travelCard, CATEGORY.entertainment, 4900], {
      type: 'refund',
      notes: 'Show postponed',
    }),
    row([9, 3, 'Birthday present', ACCOUNT.debit, CATEGORY.other, 4500], { labels: [LABEL.gifts] }),
    row([1, 20, 'Flowers', ACCOUNT.debit, CATEGORY.other, 3200], { labels: [LABEL.gifts] }),
    row([10, 12, 'Double charge', ACCOUNT.everydayCard, CATEGORY.groceries, 6180], {
      cancelled: true,
      notes: 'Reversed by the bank',
    }),
  ]
}

export interface Plan {
  id: number
  description: string
  total: number
  cents: number
  account: number
  category: number
  anchor: string
  dueDay: number
  /** Instalments already logged, from the first. */
  logged: number
}

export function plans(current: string): Plan[] {
  const plan = (
    id: number,
    description: string,
    [total, cents, logged]: [number, number, number],
    account: number,
    category: number,
    back: number,
    dueDay: number,
  ): Plan => ({ id, description, total, cents, logged, account, category, anchor: shiftMonth(current, -back), dueDay })
  return [
    // On a card, so the server logs each month by itself; logged up to this month, so a read writes nothing.
    plan(1, 'Laptop (12 payments)', [12, 12000, 9], ACCOUNT.everydayCard, CATEGORY.shopping, 8, 10),
    plan(2, 'Sofa (6 payments)', [6, 15000, 6], ACCOUNT.everydayCard, CATEGORY.housing, 15, 10),
    // From the debit account, so it stays manual: due this month and not yet logged.
    plan(3, 'Bike (10 payments)', [10, 8900, 0], ACCOUNT.debit, CATEGORY.transport, 0, 28),
  ]
}

export function planTxns(plan: Plan): Txn[] {
  return Array.from({ length: plan.logged }, (_, k) => {
    const month = shiftMonth(plan.anchor, k)
    return {
      date: day(month, plan.dueDay),
      budgetMonth: month,
      description: plan.description,
      account: plan.account,
      category: plan.category,
      type: 'expense' as const,
      cents: plan.cents,
      planId: plan.id,
      installmentIndex: k + 1,
    }
  })
}
