import { afterEach, beforeEach } from 'vitest'

/** Runs each test of the enclosing block with the clock in `zone`, and puts the run's own zone back after it. */
export function inTimeZone(zone: string): void {
  let was: string | undefined
  beforeEach(() => {
    was = process.env.TZ
    process.env.TZ = zone
  })
  afterEach(() => {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  })
}

/**
 * Zones either side of UTC, with their offset in hours in November, so that a test can write a local time in UTC
 * without asking the clock it is testing.
 */
export const NOVEMBER_ZONES: ReadonlyArray<readonly [zone: string, offsetHours: number]> = [
  ['America/Los_Angeles', -8],
  ['Asia/Tokyo', 9],
  ['Pacific/Kiritimati', 14],
]

/** The instant of a local time on a November 2026 day in a zone `offsetHours` from UTC. */
export const novemberLocal = (
  offsetHours: number,
  day: number,
  hour: number,
  minute: number,
): string => new Date(Date.UTC(2026, 10, day, hour - offsetHours, minute)).toISOString()
