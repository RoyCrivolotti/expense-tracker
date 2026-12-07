/**
 * The demo ledger's month-to-month life: the same charges every month (which recurring detection finds), day-to-day
 * spending drawn from the fixture's merchants, and one holiday month much larger than the rest.
 */
import { day, shiftMonth } from './calendar'
import { ACCOUNT, CATEGORY, LABEL, type Txn } from './model'

/** Months back from the current one of the trip, the month much larger than the rest. */
export const TRIP_MONTHS_BACK = 4
const TRIP_ROWS = 700

type Fixed = [d: number, description: string, account: number, category: number, type: Txn['type'], cents: number]

/** Every month, on the same day. The electric bill's amount moves; the rest are fixed. */
const MONTHLY: Fixed[] = [
  [1, 'Payroll', ACCOUNT.debit, CATEGORY.income, 'income', 320000],
  [2, 'Rent', ACCOUNT.debit, CATEGORY.housing, 'expense', 95000],
  [5, 'Gym membership', ACCOUNT.debit, CATEGORY.health, 'expense', 3500],
  [10, 'Streaming', ACCOUNT.travelCard, CATEGORY.entertainment, 'expense', 1499],
  [12, 'Metro pass', ACCOUNT.debit, CATEGORY.transport, 'expense', 4000],
  [14, 'Phone plan', ACCOUNT.everydayCard, CATEGORY.utilities, 'expense', 2500],
  [16, 'Electric bill', ACCOUNT.debit, CATEGORY.utilities, 'expense', 8500],
  [20, 'Index fund', ACCOUNT.debit, CATEGORY.investments, 'investment', 40000],
]

type Occasional = [
  every: number,
  at: number,
  days: number[],
  pool: string[],
  account: number,
  category: number,
  type: Txn['type'],
  cents: number,
  spread: number,
]

/** Month `i` has these when `i % every === at`. */
const OCCASIONAL: Occasional[] = [
  [
    1,
    0,
    [3, 9, 17, 24],
    ['Weekly shop', 'Supermarket'],
    ACCOUNT.everydayCard,
    CATEGORY.groceries,
    'expense',
    6000,
    1500,
  ],
  [1, 0, [7], ['Dinner out', 'Café brunch'], ACCOUNT.everydayCard, CATEGORY.dining, 'expense', 4000, 1500],
  [1, 0, [21], ['Tapas night', 'Terrace dinner'], ACCOUNT.debit, CATEGORY.dining, 'expense', 4000, 1500],
  [
    3,
    0,
    [19],
    ['Cinema tickets', 'Concert tickets'],
    ACCOUNT.travelCard,
    CATEGORY.entertainment,
    'expense',
    3500,
    1200,
  ],
  [
    2,
    1,
    [26],
    ['Bookshop', 'Hardware store', 'Shoe shop'],
    ACCOUNT.everydayCard,
    CATEGORY.shopping,
    'expense',
    5500,
    3000,
  ],
  [4, 2, [8], ['Pharmacy'], ACCOUNT.debit, CATEGORY.health, 'expense', 1800, 600],
  [5, 1, [15], ['Freelance invoice'], ACCOUNT.debit, CATEGORY.income, 'income', 60000, 20000],
]

const TRIP = ['Trip: café', 'Trip: taxi', 'Trip: museum', 'Trip: market', 'Trip: snacks', 'Trip: bus ticket']

/** Rows for every month in `months`, none dated after `today`. */
export function everyMonth(
  months: readonly string[],
  today: string,
  rand: () => number,
): Txn[] {
  const around = (
    cents: number,
    spread: number,
  ): number => cents + Math.round((rand() - 0.5) * 2 * spread)
  const pick = (pool: readonly string[]): string => pool[Math.floor(rand() * pool.length)] ?? pool[0] ?? ''
  const txns: Txn[] = []
  months.forEach((month, i) => {
    for (const [d, description, account, category, type, cents] of MONTHLY) {
      const amount = description === 'Electric bill' ? around(cents, 2500) : cents
      txns.push({ date: day(month, d), description, account, category, type, cents: amount })
    }
    for (const [every, at, days, pool, account, category, type, cents, spread] of OCCASIONAL) {
      if (i % every !== at) continue
      for (const d of days) {
        txns.push({
          date: day(month, d),
          description: pick(pool),
          account,
          category,
          type,
          cents: around(cents, spread),
        })
      }
    }
  })
  const tripMonth = shiftMonth(today.slice(0, 7), -TRIP_MONTHS_BACK)
  for (let n = 0; n < TRIP_ROWS; n += 1) {
    txns.push({
      date: day(tripMonth, 1 + (n % 28)),
      description: pick(TRIP),
      account: ACCOUNT.travelCard,
      category: CATEGORY.travel,
      type: 'expense',
      cents: around(1800, 1500),
      labels: [LABEL.trip],
    })
  }
  return txns.filter((t) => t.date <= today)
}
