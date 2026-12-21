// @vitest-environment node
// Keel's free month from its begin alone: the end of every kind of month, the moment it is over, the year a note is
// kept, and what linking does. Every date is made up; none depends on today.
import { describe, expect, it } from 'vitest'
import { decideEntitlement } from './decide'
import {
  beganMoment,
  earlierBegin,
  endOfItsDay,
  freeMonthOf,
  monthAfterLinking,
  monthEnd,
  yearAfter,
} from './freeMonth'

const endOf = (began: string) => monthEnd(new Date(began)).toISOString()

describe('when a month ends', () => {
  it.each([
    ['20 December to 20 January, over the year', '2026-12-20T09:00:00.000Z', '2027-01-20T09:00:00.000Z'],
    ['31 January to the last of February', '2027-01-31T12:00:00.000Z', '2027-02-28T12:00:00.000Z'],
    ['31 January to 29 February in a leap year', '2028-01-31T12:00:00.000Z', '2028-02-29T12:00:00.000Z'],
    ['30 January to the last of February', '2027-01-30T00:00:00.000Z', '2027-02-28T00:00:00.000Z'],
    ['29 January to the last of February', '2027-01-29T00:00:00.000Z', '2027-02-28T00:00:00.000Z'],
    ['28 February to 28 March', '2027-02-28T18:30:00.000Z', '2027-03-28T18:30:00.000Z'],
    ['the leap day to 29 March', '2028-02-29T07:15:00.000Z', '2028-03-29T07:15:00.000Z'],
    ['31 March to 30 April', '2027-03-31T00:00:00.000Z', '2027-04-30T00:00:00.000Z'],
    ['31 December to 31 January', '2027-12-31T23:59:59.999Z', '2028-01-31T23:59:59.999Z'],
    ['the last millisecond of a UTC day', '2027-01-31T23:59:59.999Z', '2027-02-28T23:59:59.999Z'],
    ['the first millisecond of a UTC day', '2027-02-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z'],
    ['1 July to 1 August', '2027-07-01T15:45:30.123Z', '2027-08-01T15:45:30.123Z'],
  ])('%s', (_what, began, ends) => {
    expect(endOf(began)).toBe(ends)
  })

  it('counts in UTC, so an hour either side of midnight UTC ends a day apart, and the zone of the server changes nothing', () => {
    const before = '2027-01-31T23:30:00.000Z'
    const after = '2027-02-01T00:30:00.000Z'
    const zone = process.env.TZ
    try {
      for (const tz of ['UTC', 'Europe/Madrid', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata']) {
        process.env.TZ = tz
        expect([endOf(before), endOf(after)], tz).toEqual(['2027-02-28T23:30:00.000Z', '2027-03-01T00:30:00.000Z'])
        expect(yearAfter(new Date('2028-02-29T23:30:00.000Z')).toISOString(), tz).toBe('2029-02-28T23:30:00.000Z')
      }
    } finally {
      process.env.TZ = zone
    }
  })

  it('is over from the very moment it ends, and runs until the millisecond before', () => {
    const began = '2027-01-31T12:00:00.000Z'
    const ends = '2027-02-28T12:00:00.000Z'
    expect(freeMonthOf(began, new Date('2027-02-28T11:59:59.999Z'))).toEqual({ state: 'running', began, ends })
    expect(freeMonthOf(began, new Date(ends))).toEqual({ state: 'over', began, ends })
    expect(freeMonthOf(began, new Date(began))).toEqual({ state: 'running', began, ends })
    expect(freeMonthOf(null, new Date(ends))).toEqual({ state: 'none' })
  })

  it('reads a begin in either stored form, and refuses one it cannot read rather than give a new month', () => {
    expect(freeMonthOf('2027-03-01 10:00:00', new Date('2027-03-02T00:00:00.000Z'))).toEqual({
      state: 'running',
      began: '2027-03-01T10:00:00.000Z',
      ends: '2027-04-01T10:00:00.000Z',
    })
    expect(() => freeMonthOf('next Tuesday', new Date())).toThrow('cannot be read')
    expect(() => beganMoment('')).toThrow('cannot be read')
  })
})

describe('the year a note is kept', () => {
  it.each([
    ['2027-01-15T08:00:00.000Z', '2028-01-15T08:00:00.000Z'],
    ['2028-02-29T00:00:00.000Z', '2029-02-28T00:00:00.000Z'],
    ['2027-02-28T23:59:59.999Z', '2028-02-28T23:59:59.999Z'],
    ['2027-12-31T23:59:59.999Z', '2028-12-31T23:59:59.999Z'],
  ])('a note written at %s goes at %s', (at, goes) => {
    expect(yearAfter(new Date(at)).toISOString()).toBe(goes)
  })
})

describe('a note’s times, moved to the end of their UTC day', () => {
  it.each([
    ['2027-01-31T00:00:00.000Z', '2027-01-31T23:59:59.999Z'],
    ['2027-01-31T23:59:59.999Z', '2027-01-31T23:59:59.999Z'],
    ['2028-02-29T12:00:00.000Z', '2028-02-29T23:59:59.999Z'],
    ['2027-12-31T08:00:00.000Z', '2027-12-31T23:59:59.999Z'],
  ])('%s is kept as %s', (at, kept) => {
    expect(endOfItsDay(new Date(at)).toISOString()).toBe(kept)
  })

  it('keep every month’s end on the same UTC date, never earlier and less than a day later', () => {
    const DAY = 24 * 60 * 60 * 1000
    for (let day = Date.UTC(2027, 0, 1); day < Date.UTC(2029, 0, 1); day += DAY) {
      for (const hour of [0, 6, 12, 18, 23.99]) {
        const began = new Date(day + hour * 60 * 60 * 1000)
        const ends = monthEnd(began)
        const kept = monthEnd(endOfItsDay(began))
        expect(kept.getTime() - ends.getTime(), began.toISOString()).toBeGreaterThanOrEqual(0)
        expect(kept.getTime() - ends.getTime(), began.toISOString()).toBeLessThan(DAY)
        expect(kept.toISOString().slice(0, 10), began.toISOString()).toBe(ends.toISOString().slice(0, 10))
      }
    }
  })
})

describe('the earlier of two begins', () => {
  it('compares moments, not text, and takes whichever is there', () => {
    expect(earlierBegin('2027-03-01T10:00:00.000Z', '2027-03-01 09:00:00')).toBe('2027-03-01 09:00:00')
    expect(earlierBegin('2027-03-01 09:00:00', '2027-03-01T10:00:00.000Z')).toBe('2027-03-01 09:00:00')
    expect(earlierBegin(null, '2027-03-01T10:00:00.000Z')).toBe('2027-03-01T10:00:00.000Z')
    expect(earlierBegin('2027-03-01T10:00:00.000Z', null)).toBe('2027-03-01T10:00:00.000Z')
    expect(earlierBegin(null, null)).toBeNull()
  })
})

describe('linking a second sign-in, which is not built yet', () => {
  const OWN = '2026-12-20T09:00:00.000Z'
  const LINKED = new Date('2026-12-27T15:00:00.000Z')

  it('the earlier month wins, ends a running one on the day of linking, and the 90 days count from that day', () => {
    const other = '2026-09-15T10:00:00.000Z'
    const after = monthAfterLinking(OWN, other, LINKED)
    expect(after).toEqual({
      beganAt: other,
      endsRunningMonth: true,
      otherEnded: '2026-10-15T10:00:00.000Z',
      notEntitledSince: LINKED.toISOString(),
    })
    // The daily check the day after linking, and on the last day: the ledger is not due before 27 March 2027.
    for (const day of ['2026-12-28T04:00:00.000Z', '2027-03-27T14:59:59.999Z']) {
      const decided = decideEntitlement(
        { free: null, notEntitledSince: after.notEntitledSince, freeMonthBeganAt: after.beganAt, subscriptions: [] },
        new Date(day),
      )
      expect(decided).toMatchObject({ state: 'free_month_over', entitled: false, until: '2026-10-15T10:00:00.000Z' })
      expect(decided.removeAfter).toBe('2027-03-27T15:00:00.000Z')
      expect(Date.parse(decided.removeAfter ?? '')).toBeGreaterThan(Date.parse(day))
    }
  })

  it.each([
    ['the other began later', '2026-12-24T00:00:00.000Z', OWN],
    ['the other never started', null, OWN],
    ['the other began earlier and still runs', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'],
  ])('never adds time and warns of nothing when %s', (_what, other, kept) => {
    const after = monthAfterLinking(OWN, other, LINKED)
    expect(after).toEqual({ beganAt: kept, endsRunningMonth: false, otherEnded: null, notEntitledSince: null })
    expect(Date.parse(after.beganAt ?? '')).toBeLessThanOrEqual(Date.parse(OWN))
  })

  it('warns of nothing when the account’s own month was over already, whose clock already runs', () => {
    const own = '2026-10-01T00:00:00.000Z'
    expect(monthAfterLinking(own, '2026-09-01T00:00:00.000Z', LINKED)).toEqual({
      beganAt: '2026-09-01T00:00:00.000Z',
      endsRunningMonth: false,
      otherEnded: null,
      notEntitledSince: null,
    })
  })

  it('with neither having had a month leaves it so', () => {
    expect(monthAfterLinking(null, null, LINKED)).toEqual({
      beganAt: null,
      endsRunningMonth: false,
      otherEnded: null,
      notEntitledSince: null,
    })
  })
})
