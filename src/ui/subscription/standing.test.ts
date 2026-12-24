import { describe, expect, it } from 'vitest'
import type { Entitlement } from '#src/data/accessApi.ts'
import { LAST_WEEK_MS, daysUntil, nearRemoval, standingOf } from './standing'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** A moment in the person's own calendar, whatever zone the tests run in. */
const local = (
  y: number,
  m: number,
  d: number,
  h = 12,
) => new Date(y, m - 1, d, h).getTime()
const iso = (ms: number) => new Date(ms).toISOString()

const entitlement = (over: Partial<Entitlement>): Entitlement => ({
  state: 'paying',
  entitled: true,
  until: null,
  renews: true,
  removeAfter: null,
  ...over,
})

describe('while the person may write', () => {
  const ends = local(2027, 1, 20, 14)
  const month = (now: number) => standingOf(entitlement({ state: 'free_month', until: iso(ends) }), now)

  it.each([
    ['a month before its end', ends - 30 * DAY, 'quiet'],
    ['a minute before its last week', ends - LAST_WEEK_MS - 60_000, 'quiet'],
    ['the moment its last week begins', ends - LAST_WEEK_MS, 'last-week'],
    ['its last day', ends - HOUR, 'last-week'],
  ])('says nothing of the free month until its last week: %s', (_, now, kind) => {
    expect(month(now).kind).toBe(kind)
  })

  it('names the day it ends in the last week', () => {
    expect(month(ends - DAY)).toEqual({ kind: 'last-week', ends: iso(ends) })
  })

  it.each(['paying', 'trial', 'renewing', 'free'] as const)('says nothing while %s, however near its end', (state) => {
    const until = iso(local(2027, 2, 20))
    expect(standingOf(entitlement({ state, until }), local(2027, 2, 19)).kind).toBe('quiet')
    expect(standingOf(entitlement({ state, until, renews: false }), local(2027, 2, 19)).kind).toBe('quiet')
  })

  it('warns in grace, with the day it ends, at any distance from it', () => {
    const until = iso(local(2027, 3, 8))
    for (const now of [local(2027, 2, 20), local(2027, 3, 7)])
      expect(standingOf(entitlement({ state: 'grace', until }), now)).toEqual({ kind: 'grace', until })
  })

  it('says nothing of a state with no end it could name', () => {
    expect(standingOf(entitlement({ state: 'grace', until: null }), 0).kind).toBe('quiet')
    expect(standingOf(entitlement({ state: 'free_month', until: null }), 0).kind).toBe('quiet')
  })
})

describe('when the person may not write', () => {
  const removeAfter = iso(local(2027, 4, 20))
  const barred = (
    over: Partial<Entitlement>,
    removable = true,
  ) => standingOf(entitlement({ entitled: false, renews: false, removeAfter, ...over }), local(2027, 2, 1), removable)

  it.each([
    ['free_month_over', iso(local(2027, 1, 20)), { why: 'month-over', on: iso(local(2027, 1, 20)) }],
    ['lapsed', iso(local(2027, 2, 20)), { why: 'ended', on: iso(local(2027, 2, 20)) }],
    ['lapsed', null, { why: 'never' }],
    ['refunded', iso(local(2027, 2, 3)), { why: 'refunded', on: iso(local(2027, 2, 3)) }],
    ['refunded', null, { why: 'refunded', on: null }],
    ['billing_retry', iso(local(2027, 3, 8)), { why: 'payment-failed' }],
  ] as const)('reads %s with an end of %s', (state, until, why) => {
    expect(barred({ state, until })).toEqual({ kind: 'barred', barred: why, removeAfter })
  })

  it('never names a removal day for an account that is never removed, or one the server did not give', () => {
    expect(barred({ state: 'lapsed', until: null }, false)).toMatchObject({ removeAfter: null })
    expect(barred({ state: 'lapsed', removeAfter: null })).toMatchObject({ removeAfter: null })
    expect(barred({ state: 'lapsed', removeAfter: 'soon' })).toMatchObject({ removeAfter: null })
  })

  it('cannot say why when the server could not read it, or said something it does not know', () => {
    expect(standingOf(undefined, 0)).toEqual({ kind: 'cant-check' })
    expect(barred({ state: 'free_month' })).toEqual({ kind: 'cant-check' })
    expect(standingOf({ entitled: false, until: null }, 0)).toEqual({ kind: 'cant-check' })
    expect(standingOf({ entitled: 'yes' } as unknown as Entitlement, 0)).toEqual({ kind: 'cant-check' })
  })
})

describe('the days before the ledger may be removed', () => {
  const day = iso(local(2027, 4, 20, 9))

  it.each([
    [local(2027, 3, 20, 23), 31, false],
    [local(2027, 3, 21, 0), 30, true],
    [local(2027, 4, 19, 23), 1, true],
    [local(2027, 4, 20, 0), 0, true],
    [local(2027, 4, 20, 23), 0, true],
    [local(2027, 4, 21, 1), -1, true],
    [local(2028, 4, 20), -366, true],
  ])('are counted in the person’s calendar days: at %s, %i', (now, days, near) => {
    expect(daysUntil(day, now)).toBe(days)
    expect(nearRemoval(day, now)).toBe(near)
  })

  it('count across a change of the clocks as whole days', () => {
    // Europe moves its clocks on the last Sunday of March; a day of 23 hours is still one day.
    expect(daysUntil(iso(local(2027, 4, 1)), local(2027, 3, 20))).toBe(12)
  })

  it('are never near without a day', () => {
    expect(nearRemoval(null, 0)).toBe(false)
  })
})
