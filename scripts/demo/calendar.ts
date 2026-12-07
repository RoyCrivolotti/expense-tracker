/** Dates and amounts for the demo ledger: months counted from a given day, and a generator that repeats itself. */

/** A small seeded generator (mulberry32): the same seed gives the same sequence on every machine. */
export function generator(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shiftMonth(
  yearMonth: string,
  by: number,
): string {
  const [year = 0, month = 1] = yearMonth.split('-').map(Number)
  const index = year * 12 + (month - 1) + by
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** A day of a month. Days run to 28 at most, so every month has them. */
export function day(
  yearMonth: string,
  d: number,
): string {
  return `${yearMonth}-${String(d).padStart(2, '0')}`
}

/** A timestamp as SQLite's `datetime('now')` writes one, fixed so the same day gives the same rows. */
export function stamp(date: string): string {
  return `${date} 12:00:00`
}

export function assertToday(today: string): void {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(today) ? Date.parse(`${today}T00:00:00Z`) : Number.NaN
  if (Number.isNaN(ms) || !new Date(ms).toISOString().startsWith(today))
    throw new Error(`today must be a date as YYYY-MM-DD, not "${today}"`)
}

export function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}
