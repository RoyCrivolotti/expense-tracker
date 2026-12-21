/**
 * Every table of the database, each with what removing a person does to it, for the tests of the removal
 * (`auth/removeUser.ts`) and of the daily check for what one left behind (`leftBehind.ts`). A new table fails them until it
 * is in one of these lists, whatever its columns are called. One kept on purpose is left alone by both.
 */
/** Emptied of the person, and of anything written of them after the removal. */
export const REMOVED = [
  ...['users', 'user_identities', 'sign_in_flows', 'sign_in_attempts', 'store_tokens', 'apple_subscriptions'],
  ...['transactions', 'transaction_attachments', 'transaction_labels', 'ledger_cells', 'ledger_months'],
  ...['accounts', 'account_statements', 'cash_actuals', 'categories', 'flags', 'labels', 'settings'],
  ...['goal_scenarios', 'installment_plans', 'wealth_accounts', 'wealth_checkins', 'wealth_checkin_entries'],
  ...['capture_keys', 'capture_cards', 'capture_events', 'capture_counters', 'capture_templates'],
  ...['capture_merchants', 'capture_card_bills', 'capture_same_answers', 'recommendations'],
  ...['push_subscriptions', 'push_settings', 'access_requests', 'owner_revision'],
]
/** Left as they are on purpose, though they name the person, with why. */
export const KEPT: Record<string, string> = {
  allowed_users: 'who may enter the old address, which only its own screens change',
  user_group_grants: 'what they may use at the old address, which only its own screens change',
}
/** Not about any person, with what they hold. */
export const NAMES_NOBODY: Record<string, string> = {
  _migrations: 'which migrations the database has had',
  free_month_key: 'a check value of the key the free-month notes are kept under',
}
/** Emptied of the person and kept, which has tests of its own. */
export const SESSIONS = 'sessions'
/**
 * Written by the removal on purpose, a note per sign-in of a free month that began, naming nobody. The daily check for
 * what a person left behind never touches it; the daily clean-up of ended sign-ins deletes each note after its year.
 */
export const NOTES = 'free_month_notes'

export const PLACED = [...REMOVED, ...Object.keys(KEPT), ...Object.keys(NAMES_NOBODY), SESSIONS, NOTES]
