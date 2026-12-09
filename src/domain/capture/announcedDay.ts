/**
 * Whether a payment was announced for a later day, and whether that day has come. Apart from `reviewDates.ts` so the
 * app's count, which every start runs, does not bring the rest of the review's date rules with it.
 */

/** `occurredAt` as the Worker writes it: the phone's own date and time, with its offset, never `Z`. */
export const WITH_OFFSET = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):\d{2}(?:\.\d+)?([+-])(\d{2}):(\d{2})$/

/**
 * Whether the push named a later day than the one it arrived on, as a bank does when it announces a bill the evening
 * before: the money has not moved yet. A payment pushed as it happens is dated by its arrival, or earlier when the push
 * came late. A row in UTC has no phone day to compare with and counts as not announced.
 */
export function isAnnounced(
  occurredAt: string,
  localDate: string,
): boolean {
  const m = WITH_OFFSET.exec(occurredAt)
  return m !== null && m[1]! < localDate
}

/**
 * Whether an announced payment's day is still to come on `today`, the phone's calendar day. Until then it is listed
 * but not counted: no money has moved. On the day itself it counts like any other.
 */
export function waitsForItsDay(
  occurredAt: string,
  localDate: string,
  today: string,
): boolean {
  return isAnnounced(occurredAt, localDate) && localDate > today
}

/**
 * The phone's calendar day at `now`, read with the offset the phone wrote into `occurredAt`: the server has no other
 * clock of the person's. Null for a row in UTC.
 */
export function phoneDay(
  occurredAt: string,
  now: Date,
): string | null {
  const m = WITH_OFFSET.exec(occurredAt)
  if (!m) return null
  const offset = (m[4] === '-' ? -1 : 1) * (Number(m[5]) * 60 + Number(m[6]))
  return new Date(now.getTime() + offset * 60_000).toISOString().slice(0, 10)
}

/** `waitsForItsDay` on the server, which knows the time but not the person's day. */
export function waitsAt(
  occurredAt: string,
  localDate: string,
  now: Date,
): boolean {
  const today = phoneDay(occurredAt, now)
  return today !== null && waitsForItsDay(occurredAt, localDate, today)
}
