/**
 * What the reset removes of people, besides every ledger, when it is told whom to keep: the rows of everyone else in the
 * tables it otherwise leaves as they are (`KEPT_TABLES`). Each of those tables has a rule here, and the type fails the
 * build when a new one has none.
 */
import type { KEPT_TABLES } from './sql'

/** Addresses as SQL text, in lower case. */
const listed = (keep: readonly string[]): string => keep.map((email) => `'${email.replace(/'/g, "''")}'`).join(', ')

/** A person carried over from before the app's own sign-in is known by `legacy_owner`, and one who came after by `email`. */
const isKept = (keep: string): string => `lower(coalesce(legacy_owner, email, '')) IN (${keep})`
const ofOthers = (keep: string): string =>
  `user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE ${isKept(keep)})`
const named = (keep: string): string => `lower(email) NOT IN (${keep})`

/** Which rows go, as a condition, in the order they can: what points at a person before the person. Null: none. */
const GOING: Record<(typeof KEPT_TABLES)[number], ((keep: string) => string) | null> = {
  sessions: ofOthers,
  user_identities: ofOthers,
  // Minutes long, and one can hold the address of somebody who never finished signing in.
  sign_in_flows: () => '1',
  sign_in_attempts: () => '1',
  store_tokens: ofOthers,
  apple_subscriptions: ofOthers,
  // Nobody's, and of no use under another environment's key. Their key's check goes with them: the next start records it.
  free_month_notes: () => '1',
  free_month_key: () => '1',
  users: (keep) => `NOT (${isKept(keep)})`,
  access_requests: named,
  user_group_grants: named,
  allowed_users: named,
  _migrations: null,
  sqlite_sequence: null,
}

/** The tables people go from that `present` has, each with the condition of the rows that go. */
function goingFrom(
  present: readonly string[],
  keep: readonly string[],
): Array<[string, string]> {
  return Object.entries(GOING).flatMap(([table, rule]) =>
    rule && present.includes(table) ? [[table, rule(listed(keep))] as [string, string]] : [],
  )
}

/** One statement that counts, table by table, the rows that would go. */
export function countGoing(
  present: readonly string[],
  keep: readonly string[],
): string {
  const counts = goingFrom(present, keep).map(([t, where]) => `(SELECT COUNT(*) FROM ${t} WHERE ${where}) AS ${t}`)
  return `SELECT ${counts.join(', ')}`
}

/** The statements that remove everyone but `keep`. A kept row may still say who let the person in: that goes as well. */
export function forgetStatements(
  present: readonly string[],
  keep: readonly string[],
): string[] {
  return [
    ...goingFrom(present, keep).map(([table, where]) => `DELETE FROM ${table} WHERE ${where}`),
    ...['user_group_grants', 'allowed_users'].map(
      (table) => `UPDATE ${table} SET granted_by = NULL WHERE lower(granted_by) NOT IN (${listed(keep)})`,
    ),
  ]
}

/** The addresses of `--forget-everyone-except`, with the owner's, who always stays. */
export function peopleToKeep(
  value: string,
  owner: string,
): string[] {
  const named = value.split(',').map((part) => part.trim().toLowerCase())
  if (!named.every((part) => /^[^\s@]+@[^\s@]+$/.test(part))) {
    throw new Error('--forget-everyone-except takes email addresses with a comma between them')
  }
  return [...new Set([owner, ...named])]
}
