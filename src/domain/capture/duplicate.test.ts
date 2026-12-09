import { describe, expect, it } from 'vitest'
import {
  ANNOUNCED_CHARGE_DAYS,
  canMatch,
  dayGap,
  mayAnswerBoth,
  paymentDirection,
  rowDirection,
  type PaymentToMatch,
} from './duplicate'

const payment = (over: Partial<PaymentToMatch> = {}): PaymentToMatch => ({
  localDate: '2026-11-10',
  amountCents: 1250,
  currency: 'EUR',
  suggestedType: 'expense',
  ...over,
})
describe('direction', () => {
  it('reads out for an expense and an investment, in for income and a refund, and nothing for an unknown type', () => {
    expect(paymentDirection('expense')).toBe('out')
    expect(paymentDirection('investment')).toBe('out')
    expect(paymentDirection('income')).toBe('in')
    expect(paymentDirection('refund')).toBe('in')
    expect(paymentDirection(null)).toBeNull()
  })

  it('reads a typed row the same way, with an investment taken back out counting as money in', () => {
    expect(rowDirection('expense', 100)).toBe('out')
    expect(rowDirection('income', 100)).toBe('in')
    expect(rowDirection('refund', 100)).toBe('in')
    expect(rowDirection('investment', 100)).toBe('out')
    expect(rowDirection('investment', -100)).toBe('in')
  })
})

describe('canMatch', () => {
  it('needs a type, an amount above zero and euros (or no currency)', () => {
    expect(canMatch(payment())).toBe(true)
    expect(canMatch(payment({ currency: null }))).toBe(true)
    expect(canMatch(payment({ suggestedType: null }))).toBe(false)
    expect(canMatch(payment({ amountCents: null }))).toBe(false)
    expect(canMatch(payment({ amountCents: 0 }))).toBe(false)
    expect(canMatch(payment({ currency: 'USD' }))).toBe(false)
  })
})

describe('dayGap', () => {
  it('counts days across a month, a year and a leap day', () => {
    expect(dayGap('2026-11-24', '2026-11-10')).toBe(14)
    expect(dayGap('2026-11-10', '2026-11-24')).toBe(-14)
    expect(dayGap('2027-01-02', '2026-12-31')).toBe(2)
    expect(dayGap('2028-03-01', '2028-02-28')).toBe(2)
  })
})

describe('a bill announced and then charged', () => {
  // Pushes on the phone's clock, UTC+1. An announcement arrives the evening before the day it names.
  const announcement = (
    day = '2026-11-10',
    at = '2026-11-09T21:30:00+01:00',
  ) => ({ occurredAt: at, localDate: day })
  const report = (
    day = '2026-11-10',
    at = `${day}T06:10:00+01:00`,
  ) => ({ occurredAt: at, localDate: day })

  it('pairs an announcement with the report that came after it, in either order of review', () => {
    expect(mayAnswerBoth(report(), announcement())).toBe(true)
    expect(mayAnswerBoth(announcement(), report())).toBe(true)
  })

  it('never pairs two reports, two announcements', () => {
    expect(mayAnswerBoth(report(), report('2026-11-10', '2026-11-10T18:00:00+01:00'))).toBe(false)
    expect(mayAnswerBoth(announcement(), announcement('2026-11-10', '2026-11-09T21:35:00+01:00'))).toBe(false)
  })

  it('never pairs an announcement that arrived after the report', () => {
    const late = announcement('2026-11-11', '2026-11-10T07:00:00+01:00')
    expect(mayAnswerBoth(late, report())).toBe(false)
    expect(mayAnswerBoth(report(), late)).toBe(false)
    // A report stored in UTC, from before the Worker kept the phone's offset, counts as reported whatever its date says,
    // so only the arrival tells this announcement came after it.
    const stored = { occurredAt: '2026-11-08T10:00:00.000Z', localDate: '2026-11-10' }
    expect(mayAnswerBoth(announcement('2026-11-10', '2026-11-09T21:30:00+01:00'), stored)).toBe(false)
    expect(mayAnswerBoth(announcement(), { ...stored, occurredAt: '2026-11-09T22:00:00.000Z' })).toBe(true)
  })

  it('pairs a report dated from a day before the named day to seven days after, and no earlier or later', () => {
    const at = (day: string) => mayAnswerBoth(report(day, '2026-11-18T23:00:00+01:00'), announcement())
    expect(ANNOUNCED_CHARGE_DAYS).toBe(7)
    expect(['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-17', '2026-11-18'].map(at)).toEqual([
      false,
      true,
      true,
      true,
      false,
    ])
  })

  it('refuses arrivals at the same instant, and compares instants whatever offset each is written with', () => {
    // A report in UTC counts as reported on any day, so these reach the arrival comparison.
    const at = (occurredAt: string) => mayAnswerBoth({ occurredAt, localDate: '2026-11-10' }, announcement())
    // The announcement arrived at 20:30 UTC: the same instant, then half an hour later though its text sorts first.
    expect([at('2026-11-09T20:30:00.000Z'), at('2026-11-09T21:00:00.000Z')]).toEqual([false, true])
    // An earlier instant whose text sorts after the announcement's.
    expect(mayAnswerBoth(report('2026-11-10', '2026-11-10T02:00:00+09:00'), announcement())).toBe(false)
  })
})
