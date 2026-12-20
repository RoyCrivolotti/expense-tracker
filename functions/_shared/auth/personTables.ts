/**
 * The tables that hold something of a person, by how each row names them. Two things read them, the removal of a person
 * (`removeUser.ts`) and the daily check for what one left behind (`leftBehind.ts`), so a table added here is in both.
 * `testing/tablePlaces.ts` says where every table of the database belongs, and tests fail for one that has no place.
 */
import { personKey } from './rateCounter'

/**
 * Everything stored under an owner's key. Two go by themselves: `wealth_checkin_entries` with `wealth_checkins` and
 * `transaction_labels` with `transactions` (ON DELETE CASCADE), and the totals are kept by triggers on `transactions`.
 * `transactions` goes before the accounts and categories it refers to, and that is the order of the list.
 */
export const LEDGER_TABLES = [
  'transactions',
  'account_statements',
  'cash_actuals',
  'transaction_attachments',
  'flags',
  'labels',
  'categories',
  'capture_keys',
  'capture_cards',
  'capture_events',
  'capture_counters',
  'capture_templates',
  'capture_merchants',
  'capture_card_bills',
  'capture_same_answers',
  'push_subscriptions',
  'push_settings',
  'recommendations',
  'accounts',
  'settings',
  'goal_scenarios',
  'installment_plans',
  'wealth_checkins',
  'wealth_accounts',
  'owner_revision',
] as const

/**
 * What is stored under a person's number with no foreign key to `users`: the column, and what it holds for person `id`.
 * Their sessions and sign-ins have one, so the database itself refuses to leave those behind.
 */
export const NUMBERED_TABLES: readonly { table: string; column: string; holds: (id: number) => number | string }[] = [
  { table: 'sign_in_flows', column: 'user_id', holds: (id) => id },
  { table: 'sign_in_flows', column: 'resolved_user_id', holds: (id) => id },
  { table: 'sign_in_attempts', column: 'who', holds: personKey },
  { table: 'store_tokens', column: 'user_id', holds: (id) => id },
  { table: 'apple_subscriptions', column: 'user_id', holds: (id) => id },
]
