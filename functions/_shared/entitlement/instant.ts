/**
 * The one format of every date the subscription tables hold: `toISOString()`, UTC to the millisecond
 * (`2027-03-01T09:00:00.000Z`). Every such string is the same length with its fields in order, so comparing two as
 * text, which SQL does, gives the same order as comparing the moments. Apple's dates are UNIX milliseconds and reach
 * the tables only through `isoFromAppleMs`; a stored date is read back only through `instantMs`.
 */

const INSTANT_SHAPE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

/**
 * SQL that is true exactly when `instantMs` reads the date in `column`: SQLite's `strftime` writes a date in the
 * format back as it was, and anything else differently or as NULL. The `+0 seconds` makes it carry an hour of 24 into
 * the next day, which it otherwise writes back unchanged. (D1 refuses a GLOB pattern long enough to check the shape.)
 */
export function sqlIsInstant(column: string): string {
  return `(strftime('%Y-%m-%dT%H:%M:%fZ', ${column}, '+0 seconds') IS ${column})`
}

/** Past this, `toISOString()` writes a six-digit year with a sign, which no longer sorts as text. */
const LATEST_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999)

/** One of Apple's dates in the tables' format. Anything that is not a whole millisecond Apple could send throws. */
export function isoFromAppleMs(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > LATEST_MS) throw new RangeError(`not a date Apple could send: ${ms}`)
  return new Date(ms).toISOString()
}

/**
 * A stored date in milliseconds, or NaN for anything not in the format, a day that does not exist (`2027-02-30`) or
 * an hour of 24 included. A caller reads NaN as "no date", which never entitles.
 */
export function instantMs(text: unknown): number {
  if (typeof text !== 'string' || !INSTANT_SHAPE.test(text)) return Number.NaN
  const ms = Date.parse(text)
  return !Number.isNaN(ms) && new Date(ms).toISOString() === text ? ms : Number.NaN
}
