/**
 * Keel's own free month, worked out from when it began and nothing else: no database, no settings, no call to Apple.
 * It begins when a person starts their ledger (`users.free_month_began_at`), or earlier, when one of their sign-ins had
 * a month before and its note is still kept (`auth/freeMonthNotes.ts`). It is given once per Google or Apple account.
 *
 * Every date is counted in UTC, the same moment one calendar month later, so the end never depends on where the server
 * or the person is. The page shows it in the person's own zone; around midnight UTC that day can be one either side of
 * the day they pressed Start in their zone, never more.
 */
import { storedTimeMs } from '../storedTime'

/** Before Start: what Start would give. After: the person's own month. `none` is no month at all, begun or noted. */
export type FreeMonth = { state: 'none' } | { state: 'running' | 'over'; began: string; ends: string }

/**
 * `at` moved by whole calendar months in UTC, at the same time of day. A day the month it lands in does not have is that
 * month's last: 31 January is followed by 28 February, or 29 in a leap year, and a year after 29 February is 28 February.
 */
function addUtcMonths(
  at: Date,
  months: number,
): Date {
  const year = at.getUTCFullYear()
  const month = at.getUTCMonth() + months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(at.getUTCDate(), lastDay),
      at.getUTCHours(),
      at.getUTCMinutes(),
      at.getUTCSeconds(),
      at.getUTCMilliseconds(),
    ),
  )
}

/** When a month that began at `began` ends: 20 December to 20 January, 31 January to 28 February. */
export function monthEnd(began: Date): Date {
  return addUtcMonths(began, 1)
}

/** When a note written at `at` is to go: a year later, by the same rule. */
export function yearAfter(at: Date): Date {
  return addUtcMonths(at, 12)
}

/**
 * The last millisecond of `at`'s UTC day. A begin moved there keeps its date, so its month ends on the same date, no
 * earlier and less than a day later; a note's day to go moved there is still at least a year away.
 */
export function endOfItsDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), 23, 59, 59, 999))
}

/** A stored begin as a moment. A begin that cannot be read is an error, never "no month": that would give a new one. */
export function beganMoment(beganAt: string): Date {
  const ms = storedTimeMs(beganAt)
  if (Number.isNaN(ms)) throw new Error('free month: a begin date that cannot be read')
  return new Date(ms)
}

/** The month that began at `beganAt` (null: none), as it reads at `now`. It is over from the moment it ends. */
export function freeMonthOf(
  beganAt: string | null,
  now: Date,
): FreeMonth {
  if (beganAt === null) return { state: 'none' }
  const began = beganMoment(beganAt)
  const ends = monthEnd(began)
  return {
    state: now.getTime() < ends.getTime() ? 'running' : 'over',
    began: began.toISOString(),
    ends: ends.toISOString(),
  }
}

/** The earlier of two begins, either of which may be missing. Text is compared as moments, never as text. */
export function earlierBegin(
  a: string | null,
  b: string | null,
): string | null {
  if (a === null || b === null) return a ?? b
  return beganMoment(b).getTime() < beganMoment(a).getTime() ? b : a
}

/** What the month and the person's clock become when a second sign-in, with a month of its own, is linked. */
export interface AfterLinking {
  /** The begin the account keeps: the earlier of the two. Linking never adds time. */
  beganAt: string | null
  /** The account's own month was running, and linking ends it: the sheet warns before the person presses. */
  endsRunningMonth: boolean
  /** When the other sign-in's month ended, for that warning; null when linking ends nothing. */
  otherEnded: string | null
  /**
   * What to set `users.not_entitled_since` to when linking ends a running month: the day of linking, so the 90 days
   * before deletion count from it and not from a month that ended long ago. Null leaves the column as it is.
   */
  notEntitledSince: string | null
}

/**
 * The rule for linking two sign-ins, which is not built yet: `kept` is the month of the account that stays, `other`
 * that of the sign-in being linked (its account's, or its note's), `linkedAt` the moment of linking.
 */
export function monthAfterLinking(
  kept: string | null,
  other: string | null,
  linkedAt: Date,
): AfterLinking {
  const beganAt = earlierBegin(kept, other)
  const keptRunning = freeMonthOf(kept, linkedAt).state === 'running'
  const after = freeMonthOf(beganAt, linkedAt)
  if (!keptRunning || after.state !== 'over') {
    return { beganAt, endsRunningMonth: false, otherEnded: null, notEntitledSince: null }
  }
  return { beganAt, endsRunningMonth: true, otherEnded: after.ends, notEntitledSince: linkedAt.toISOString() }
}
