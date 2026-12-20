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

/**
 * SQL that is true when the `sessions` row called `s` was over at `at` already: ended, out of unused days, or a year
 * old, whichever came first. Unlike the rule above, a date it cannot read makes it false, since this one decides what
 * is deleted.
 */
export const overSinceSql = (at: string): string =>
  `(julianday(s.ended_at) <= julianday(${at})
  OR julianday(s.idle_expires_at) <= julianday(${at}) OR julianday(s.expires_at) <= julianday(${at}))`
