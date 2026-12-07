/** The demo ledger's wealth check-ins and the payments waiting in To review. */
import { day, dayBefore, stamp } from './calendar'
import { ACCOUNT, type Row } from './model'

/** A check-in every third month, each a little further on. */
export function wealthRows(
  owner: string,
  months: readonly string[],
): { accounts: Row[]; checkins: Row[]; entries: Row[] } {
  const accounts: Row[] = [
    [1, 'Brokerage', 'investment'],
    [2, 'Savings account', 'cash'],
    [3, 'Car loan', 'debt'],
  ].map(([id, name, kind], i) => ({
    id,
    owner,
    name,
    kind,
    sort_order: i,
    archived: 0,
    created_at: stamp(day(months[0] ?? '', 1)),
  }))
  const checkinMonths = months.filter((_, i) => i % 3 === 0 && i < months.length - 1)
  const checkins: Row[] = checkinMonths.map((month, i) => ({
    id: i + 1,
    owner,
    checkin_date: day(month, 28),
    note: i === 0 ? 'First check-in' : null,
    created_at: stamp(day(month, 28)),
  }))
  const entries: Row[] = checkinMonths.flatMap((_, i) =>
    [1_260_000 + i * 160_000, 840_000 + i * 45_000, Math.max(0, 600_000 - i * 90_000)].map((value, a) => ({
      id: i * 3 + a + 1,
      checkin_id: i + 1,
      account_id: a + 1,
      value_cents: value,
    })),
  )
  return { accounts, checkins, entries }
}

/** Two card payments waiting in To review, as the capture Worker leaves them. No push or key is needed to show them. */
export function reviewRows(
  owner: string,
  today: string,
): Row[] {
  return [
    ['demo-review-1', dayBefore(today), 'CORNER BAKERY', 'Bakery', 640],
    ['demo-review-2', today, 'CITY PARKING', 'Parking', 450],
  ].map(([id, date, merchant, description, cents]) => ({
    id,
    owner,
    account_id: ACCOUNT.everydayCard,
    amount_cents: cents,
    currency: 'EUR',
    occurred_at: `${date}T09:30:00.000Z`,
    local_date: date,
    merchant_raw: merchant,
    description_suggested: description,
    suggested_type: 'expense',
    state: 'open',
    txn_id: null,
    created_at: `${date}T09:30:05.000Z`,
    decided_at: null,
    not_card_bill: 0,
  }))
}
