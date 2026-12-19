/**
 * SQL that is true when the `sessions` row called `s` is live at `at` (a bound ISO moment): the rule `readSession`
 * applies to a request, for a statement that asks about a session nobody is using at that moment. It only reads, so
 * asking never counts as a use.
 *
 * `julianday` reads both formats the tables hold and gives NULL for a date it cannot read, which is then not live.
 */
export const liveSessionSql = (at: string): string =>
  `(s.ended_at IS NULL AND s.user_id IS NOT NULL
  AND julianday(s.idle_expires_at) > julianday(${at}) AND julianday(s.expires_at) > julianday(${at}))`
