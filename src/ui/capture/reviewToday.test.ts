import { describe, expect, it } from 'vitest'
import { countOn, localToday } from './reviewToday'
import { untilMidnight } from './useLocalToday'

/**
 * A clock whose own calendar and UTC's disagree, as they do near midnight anywhere but on UTC itself. Built by hand
 * so the test says the same thing whatever time zone it runs in.
 */
const clock = (
  local: [number, number, number],
  utc: [number, number, number],
) =>
  ({
    getFullYear: () => local[0],
    getMonth: () => local[1] - 1,
    getDate: () => local[2],
    getUTCFullYear: () => utc[0],
    getUTCMonth: () => utc[1] - 1,
    getUTCDate: () => utc[2],
    toISOString: () => `${utc[0]}-${String(utc[1]).padStart(2, '0')}-${String(utc[2]).padStart(2, '0')}T23:30:00.000Z`,
  }) as unknown as Date

describe('today, for "Today" and "Yesterday" on a row', () => {
  it('is the day on this device just after its midnight, while UTC is still on the day before', () => {
    expect(localToday(clock([2026, 11, 10], [2026, 11, 9]))).toBe('2026-11-10')
  })

  it('is the day on this device just before its midnight, when UTC is already on the next day', () => {
    expect(localToday(clock([2026, 12, 31], [2027, 1, 1]))).toBe('2026-12-31')
  })

  it('pads the month and the day', () => {
    expect(localToday(clock([2026, 3, 5], [2026, 3, 5]))).toBe('2026-03-05')
  })

  it('reads the device\u2019s own clock when given none', () => {
    expect(localToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('countOn', () => {
  // Announced on the evening of Fri 13 Nov, Madrid time, for Sat 14 Nov.
  const ahead = { id: 'b', occurredAt: '2026-11-13T20:15:07+01:00', localDate: '2026-11-14' }
  const plain = { id: 'a', occurredAt: '2026-11-13T09:41:07+01:00', localDate: '2026-11-13' }
  const read = { count: 1, day: '2026-11-13' }

  it('adds a loaded payment whose day has come since the read, and takes one off when the clock goes back', () => {
    expect(countOn(read, [plain, ahead], new Set(), '2026-11-13')).toBe(1)
    expect(countOn(read, [plain, ahead], new Set(), '2026-11-14')).toBe(2)
    expect(countOn({ count: 2, day: '2026-11-14' }, [plain, ahead], new Set(), '2026-11-13')).toBe(1)
  })

  it('takes a payment waiting out its undo off only when it counts today, or is no longer loaded', () => {
    expect(countOn(read, [plain, ahead], new Set(['b']), '2026-11-13')).toBe(1)
    expect(countOn(read, [plain, ahead], new Set(['b']), '2026-11-14')).toBe(1)
    expect(countOn(read, [plain, ahead], new Set(['a', 'b']), '2026-11-14')).toBe(0)
    expect(countOn(read, [ahead], new Set(['a']), '2026-11-13')).toBe(0)
  })
})

describe('untilMidnight', () => {
  it('waits until just past the next midnight on this device', () => {
    expect(untilMidnight(new Date(2026, 10, 13, 23, 58))).toBe(2 * 60_000 + 1_000)
    expect(untilMidnight(new Date(2026, 10, 14, 0, 0))).toBe(24 * 3_600_000 + 1_000)
  })
})
