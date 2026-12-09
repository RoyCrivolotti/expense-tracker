import { waitsForItsDay } from '#src/domain/capture/announcedDay.ts'

/** Today on this device's calendar, as `YYYY-MM-DD`: what "Today" and "Yesterday" on a row are counted from. */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Whether a waiting payment counts towards the number the app shows on this device's `today`: every one but a payment
 * the bank announced for a day still to come. The server counts by the same rule (`OpenCount.due`).
 */
export function countsToday(
  payment: { occurredAt: string; localDate: string },
  today: string = localToday(),
): boolean {
  return !waitsForItsDay(payment.occurredAt, payment.localDate, today)
}

/**
 * The number the app shows on `today`. The server counted `read.count` on `read.day`; each loaded payment whose day has
 * come since adds one (and one whose day is again ahead, with the clock put back, takes one off). A payment decided here
 * and waiting out its undo is off the number when it counts today, or when it is no longer loaded.
 */
export function countOn(
  read: { count: number; day: string },
  rows: readonly { id: string; occurredAt: string; localDate: string }[],
  hidden: ReadonlySet<string>,
  today: string,
): number {
  const moved = rows.reduce((n, r) => n + Number(countsToday(r, today)) - Number(countsToday(r, read.day)), 0)
  const off = [...hidden].filter((id) => {
    const row = rows.find((r) => r.id === id)
    return !row || countsToday(row, today)
  }).length
  return Math.max(0, read.count + moved - off)
}
