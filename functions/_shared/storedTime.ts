/** SQLite's `datetime('now')`: UTC, with a space and no zone. */
const SQLITE_DATETIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/

/**
 * A stored moment in milliseconds, or NaN when it cannot be read. The tables hold two formats, `datetime('now')`
 * (`2026-12-12 18:00:00`) and `toISOString()` (`2026-12-12T09:00:00.000Z`). Both are UTC, but `Date.parse` reads the
 * first as local time, and the two do not sort together as text, so a moment is compared as a number read here.
 */
export function storedTimeMs(text: string | null | undefined): number {
  if (typeof text !== 'string') return Number.NaN
  return Date.parse(SQLITE_DATETIME.test(text) ? `${text.replace(' ', 'T')}Z` : text)
}
