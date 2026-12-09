import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import { matchPushesToSeries } from '#src/domain/capture/seriesMatch.ts'
import { groupTransactions } from '#src/domain/engine/recurringDetect.ts'
import { SERIES_LOOKAHEAD_DAYS, SERIES_LOOKBACK_DAYS } from '../adapters/d1CaptureNotices'

const DAY = 86_400_000
/** Every how many days a payment is tried. */
const STEP = 3
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Months a series' first charge falls in: a long one, the one whose series crosses February, and two that cross a year end. */
const FIRST_MONTHS = [0, 7, 10, 11]

/** The series' four charges: the same day of four months running, the last one `late` days off its day. */
function chargesFrom(
  month: number,
  day: number,
  late: number,
): string[] {
  const dates = [0, 1, 2, 3].map((m) => {
    const last = new Date(Date.UTC(2025, month + m + 1, 0)).getUTCDate()
    return iso(Date.UTC(2025, month + m, Math.min(day, last)))
  })
  dates[3] = iso(Date.parse(dates[3]!) + late * DAY)
  return dates
}

/**
 * How many days after and before a series' newest charge a payment can still fit it, for a series due on each day of
 * the month whose newest charge came `late` days off its day. A payment fits for eleven days running (five either side
 * of a usual day), so trying every third day misses no run, and finds its end to within two days.
 */
function reach(late: number): { before: number; after: number } {
  let before = 0
  let after = 0
  const starts = FIRST_MONTHS.flatMap((month) => Array.from({ length: 31 }, (_, i) => [month, i + 1] as const))
  for (const [month, day] of starts) {
    const dates = chargesFrom(month, day, late)
    const rows = dates.map((date, i) => makeTransaction({ id: i + 1, date, description: 'Bill', amountCents: 999 }))
    const groups = groupTransactions(rows)
    const newest = Date.parse(dates[3]!)
    for (let gap = -40; gap <= 200; gap += STEP) {
      const localDate = iso(newest + gap * DAY)
      const push = {
        id: 'p',
        createdAt: `${localDate}T10:00:00.000Z`,
        localDate,
        amountCents: 999,
        currency: 'EUR',
        suggestedType: 'expense' as const,
        accountId: null,
        votedDescription: null,
      }
      if (matchPushesToSeries([push], [], { groups }).get('p')?.kind === 'none') continue
      before = Math.max(before, gap + STEP - 1)
      after = Math.max(after, STEP - 1 - gap)
    }
  }
  return { before, after }
}

describe('how far from its newest charge a payment can fit a monthly series', () => {
  it.each([-4, 0, 4])(
    'is within the days the notification’s series read looks through, newest charge %i days off',
    (late) => {
      const found = reach(late)
      expect(found.before).toBeGreaterThan(30)
      expect(found.before).toBeLessThanOrEqual(SERIES_LOOKBACK_DAYS / 1.5)
      expect(found.after).toBeLessThanOrEqual(SERIES_LOOKAHEAD_DAYS)
    },
  )
})
