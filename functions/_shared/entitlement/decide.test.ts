// @vitest-environment node
// The decision from stored rows alone: one case for each state a person can be in and each rule that picks between
// them, at the exact instants where a month, a leap day or a day ends. The product ids are made up.
import { describe, expect, it } from 'vitest'
import { accessEndedAt, decideEntitlement, withClock, type StoredSubscription } from './decide'
import { instantMs, isoFromAppleMs } from './instant'

const MONTHLY = 'example.fake.monthly'
const YEARLY = 'example.fake.yearly'

function row(fields: Partial<StoredSubscription> = {}): StoredSubscription {
  return {
    originalTransactionId: '0000000000000001',
    productId: MONTHLY,
    status: 1,
    expiresAt: '2027-04-30T23:59:59.999Z',
    graceExpiresAt: null,
    autoRenew: 1,
    inIntroOffer: 0,
    revokedAt: null,
    ...fields,
  }
}

const at = (iso: string) => new Date(iso)
const clock = (notEntitledSince: string | null) => ({ notEntitledSince, freeMonthBeganAt: null })

function decide(
  subscriptions: StoredSubscription[],
  now: string,
  extra: { free?: string; since?: string } = {},
) {
  return decideEntitlement(
    { free: extra.free ?? null, notEntitledSince: extra.since ?? null, freeMonthBeganAt: null, subscriptions },
    at(now),
  )
}

describe('decideEntitlement, one case per state', () => {
  it('answers lapsed with no product for someone who never subscribed', () => {
    expect(decide([], '2027-03-01T09:00:00.000Z')).toEqual({
      state: 'lapsed',
      entitled: false,
      until: null,
      renews: false,
      productId: null,
      removeAfter: null,
    })
  })

  it('answers trial during the free month, and paying once it is paid', () => {
    const now = '2027-04-30T23:59:59.998Z'
    expect(decide([row({ inIntroOffer: 1 })], now)).toEqual({
      state: 'trial',
      entitled: true,
      until: '2027-04-30T23:59:59.999Z',
      renews: true,
      productId: MONTHLY,
      removeAfter: null,
    })
    expect(decide([row({ autoRenew: 0 })], now)).toMatchObject({ state: 'paying', entitled: true, renews: false })
  })

  it('answers renewing from the expiry until 24 hours after it, and only while auto-renew is on', () => {
    const leapDay = row({ expiresAt: '2028-02-29T00:00:00.000Z' })
    expect(decide([leapDay], '2028-02-28T23:59:59.999Z').state).toBe('paying')
    expect(decide([leapDay], '2028-02-29T00:00:00.000Z')).toMatchObject({
      state: 'renewing',
      entitled: true,
      until: '2028-02-29T00:00:00.000Z',
      renews: true,
    })
    expect(decide([leapDay], '2028-02-29T23:59:59.999Z').state).toBe('renewing')
    expect(decide([leapDay], '2028-03-01T00:00:00.000Z')).toMatchObject({
      state: 'lapsed',
      entitled: false,
      until: '2028-02-29T00:00:00.000Z',
      renews: false,
      productId: MONTHLY,
    })
    expect(decide([{ ...leapDay, autoRenew: 0 }], '2028-02-29T00:00:00.000Z').state).toBe('lapsed')
  })

  it('answers grace, entitled, until the grace ends, and billing_retry, not entitled, from that instant', () => {
    const grace = row({ status: 4, expiresAt: '2027-12-15T10:00:00.000Z', graceExpiresAt: '2027-12-31T23:59:59.000Z' })
    expect(decide([grace], '2027-12-31T23:59:58.999Z')).toMatchObject({
      state: 'grace',
      entitled: true,
      until: '2027-12-31T23:59:59.000Z',
      renews: true,
    })
    expect(decide([grace], '2027-12-31T23:59:59.000Z')).toMatchObject({
      state: 'billing_retry',
      entitled: false,
      until: '2027-12-31T23:59:59.000Z',
    })
    expect(decide([{ ...grace, graceExpiresAt: null }], '2027-12-01T00:00:00.000Z')).toMatchObject({
      state: 'billing_retry',
      entitled: false,
      until: '2027-12-15T10:00:00.000Z',
    })
  })

  it('answers billing_retry, not entitled, for Apple still retrying, until the grace end or else the period end', () => {
    const retry = row({ status: 3, expiresAt: '2027-02-28T23:59:59.000Z' })
    expect(decide([retry], '2027-02-01T00:00:00.000Z')).toMatchObject({
      state: 'billing_retry',
      entitled: false,
      until: '2027-02-28T23:59:59.000Z',
      renews: true,
    })
    expect(
      decide([{ ...retry, graceExpiresAt: '2027-03-01T00:00:00.000Z' }], '2027-02-01T00:00:00.000Z'),
    ).toMatchObject({
      state: 'billing_retry',
      entitled: false,
    })
    expect(decide([{ ...retry, graceExpiresAt: '2027-03-01T00:00:00.000Z' }], '2027-04-01T00:00:00.000Z').until).toBe(
      '2027-03-01T00:00:00.000Z',
    )
  })

  it('answers lapsed for an expired subscription, whatever its expiry says', () => {
    expect(decide([row({ status: 2, autoRenew: 0 })], '2027-05-02T00:00:00.000Z')).toMatchObject({
      state: 'lapsed',
      entitled: false,
      until: '2027-04-30T23:59:59.999Z',
      renews: false,
      productId: MONTHLY,
    })
    expect(decide([row({ status: 2 })], '2027-03-01T00:00:00.000Z').entitled).toBe(false)
  })

  it('answers refunded from the revocation date, and not a millisecond before', () => {
    const refunded = row({ revokedAt: '2027-03-31T00:00:00.000Z' })
    expect(decide([refunded], '2027-03-30T23:59:59.999Z').state).toBe('paying')
    expect(decide([refunded], '2027-03-31T00:00:00.000Z')).toEqual({
      state: 'refunded',
      entitled: false,
      until: '2027-03-31T00:00:00.000Z',
      renews: false,
      productId: MONTHLY,
      removeAfter: null,
    })
    expect(decide([row({ status: 5 })], '2027-03-01T00:00:00.000Z')).toMatchObject({
      state: 'refunded',
      entitled: false,
      until: null,
    })
  })

  it('answers free for the free mark, whatever the subscriptions say', () => {
    const free = { state: 'free', entitled: true, until: null, renews: false, productId: null, removeAfter: null }
    expect(decide([], '2027-03-01T00:00:00.000Z', { free: 'gift', since: '2027-01-01T00:00:00.000Z' })).toEqual(free)
    expect(decide([row({ status: 5 })], '2027-03-01T00:00:00.000Z', { free: 'gift' })).toEqual(free)
    expect(decide([row()], '2027-03-01T00:00:00.000Z', { free: 'gift' })).toEqual(free)
  })

  it('counts a Sandbox purchase like any other, since the decision never sees the environment', () => {
    expect(decide([row()], '2027-03-01T00:00:00.000Z').entitled).toBe(true)
  })
})

describe('decideEntitlement, between two subscriptions', () => {
  const lapsed = row({ originalTransactionId: '0000000000000001', status: 2, expiresAt: '2027-06-01T00:00:00.000Z' })
  const paying = row({ originalTransactionId: '0000000000000002', productId: YEARLY })
  const grace = row({
    originalTransactionId: '0000000000000003',
    status: 4,
    expiresAt: '2027-02-20T00:00:00.000Z',
    graceExpiresAt: '2027-03-05T00:00:00.000Z',
  })
  const now = '2027-03-01T00:00:00.000Z'

  it('takes the entitled one, in either order, even when the other ends later', () => {
    expect(decide([lapsed, paying], now)).toMatchObject({ state: 'paying', productId: YEARLY })
    expect(decide([paying, lapsed], now)).toMatchObject({ state: 'paying', productId: YEARLY })
  })

  it('takes the later end when both are entitled, or both are not', () => {
    expect(decide([grace, paying], now)).toMatchObject({ state: 'paying', until: '2027-04-30T23:59:59.999Z' })
    expect(decide([paying, grace], now)).toMatchObject({ state: 'paying' })
    const refunded = row({
      originalTransactionId: '0000000000000004',
      status: 5,
      revokedAt: '2027-02-01T00:00:00.000Z',
    })
    expect(decide([refunded, lapsed], '2027-07-01T00:00:00.000Z')).toMatchObject({ state: 'lapsed' })
    expect(decide([lapsed, refunded], '2027-07-01T00:00:00.000Z')).toMatchObject({ state: 'lapsed' })
  })

  it('prefers any dated row over one that cannot be read', () => {
    const broken = row({ originalTransactionId: '0000000000000005', expiresAt: null })
    expect(decide([broken, lapsed], '2027-07-01T00:00:00.000Z')).toMatchObject({ until: '2027-06-01T00:00:00.000Z' })
    expect(decide([lapsed, broken], '2027-07-01T00:00:00.000Z')).toMatchObject({ until: '2027-06-01T00:00:00.000Z' })
  })
})

describe('decideEntitlement, a row it cannot read', () => {
  const now = '2027-03-01T00:00:00.000Z'
  const notEntitled = { state: 'lapsed', entitled: false, until: null, renews: false, productId: MONTHLY }

  it.each([
    ['an unknown status', { status: 9 }],
    ['status 0', { status: 0 }],
    ['a status stored as text', { status: '1' as unknown as number }],
    ['a NULL expiry', { expiresAt: null }],
    ['an expiry of "soon"', { expiresAt: 'soon' }],
    ['an expiry on a day that does not exist', { expiresAt: '2027-02-30T00:00:00.000Z' }],
    ['an expiry in another format', { expiresAt: '2027-04-30 23:59:59' }],
    ['an expiry without milliseconds', { expiresAt: '2027-04-30T23:59:59Z' }],
    ['a revocation date that cannot be read', { revokedAt: 'yesterday' }],
    ['an auto-renew flag that is not 0 or 1', { autoRenew: 2 }],
    ['an intro-offer flag that is not 0 or 1', { inIntroOffer: -1 }],
  ] as const)('is not entitled with %s', (_, fields) => {
    expect(decide([row(fields)], now)).toMatchObject(notEntitled)
  })

  it('is not entitled in grace when the grace end cannot be read', () => {
    expect(decide([row({ status: 4, graceExpiresAt: 'later' })], now)).toMatchObject({ entitled: false })
  })
})

describe('removeAfter', () => {
  it('is the clock plus 90 days to the millisecond, across a leap day and a month end', () => {
    const lapsed = (since: string) => decide([], '2028-03-01T00:00:00.000Z', { since }).removeAfter
    expect(lapsed('2027-12-01T00:00:00.000Z')).toBe('2028-02-29T00:00:00.000Z')
    expect(lapsed('2027-11-30T23:59:59.999Z')).toBe('2028-02-28T23:59:59.999Z')
    expect(lapsed('2027-12-02T00:00:00.000Z')).toBe('2028-03-01T00:00:00.000Z')
    expect(lapsed('2027-12-02 00:00:00')).toBe('2028-03-01T00:00:00.000Z')
  })

  it('is null while entitled, and while the clock is not set or cannot be read', () => {
    expect(decide([row()], '2027-03-01T00:00:00.000Z', { since: '2027-01-01T00:00:00.000Z' }).removeAfter).toBeNull()
    expect(decide([], '2027-03-01T00:00:00.000Z').removeAfter).toBeNull()
    expect(decide([], '2027-03-01T00:00:00.000Z', { since: 'never' }).removeAfter).toBeNull()
  })
})

describe('the moment access ended', () => {
  const now = at('2027-03-01T00:00:00.000Z')

  it('is the end that passed, or now when there is none or it has not passed', () => {
    expect(accessEndedAt({ until: '2027-02-28T23:59:59.999Z' }, now).toISOString()).toBe('2027-02-28T23:59:59.999Z')
    expect(accessEndedAt({ until: '2027-03-01T00:00:00.001Z' }, now)).toBe(now)
    expect(accessEndedAt({ until: null }, now)).toBe(now)
    expect(accessEndedAt({}, now)).toBe(now)
  })

  it('sets removeAfter as the clock statement would leave it', () => {
    const lapsed = decide([row({ status: 2, expiresAt: '2027-02-01T00:00:00.000Z' })], now.toISOString())
    expect(withClock(lapsed, clock(null), now).removeAfter).toBe('2027-05-02T00:00:00.000Z')
    expect(withClock(lapsed, clock('2027-01-01T00:00:00.000Z'), now).removeAfter).toBe('2027-04-01T00:00:00.000Z')
    const paying = decide([row()], now.toISOString())
    expect(withClock(paying, clock('2027-01-01T00:00:00.000Z'), now)).toEqual(paying)
  })
})

describe('the date format', () => {
  it('writes Apple milliseconds as UTC to the millisecond, and reads back only that', () => {
    const ms = Date.UTC(2028, 1, 29, 23, 59, 59, 999)
    expect(isoFromAppleMs(ms)).toBe('2028-02-29T23:59:59.999Z')
    expect(instantMs(isoFromAppleMs(ms))).toBe(ms)
    expect(isoFromAppleMs(0)).toBe('1970-01-01T00:00:00.000Z')
    expect(isoFromAppleMs(Date.UTC(9999, 11, 31, 23, 59, 59, 999))).toBe('9999-12-31T23:59:59.999Z')
  })

  it('refuses anything Apple could not send', () => {
    for (const bad of [Number.NaN, Infinity, 1.5, -1, Date.UTC(10_000, 0, 1)]) {
      expect(() => isoFromAppleMs(bad), String(bad)).toThrow(RangeError)
    }
  })

  it('sorts as text exactly as the moments sort, across a year end and a leap day', () => {
    const moments = [
      Date.UTC(2027, 11, 31, 23, 59, 59, 999),
      Date.UTC(2028, 0, 1, 0, 0, 0, 0),
      Date.UTC(2028, 1, 28, 23, 59, 59, 999),
      Date.UTC(2028, 1, 29, 0, 0, 0, 0),
      Date.UTC(2028, 1, 29, 23, 59, 59, 999),
      Date.UTC(2028, 2, 1, 0, 0, 0, 0),
      Date.UTC(2028, 2, 1, 0, 0, 0, 1),
    ]
    const texts = moments.map(isoFromAppleMs)
    expect([...texts].reverse().sort()).toEqual(texts)
  })

  it('reads nothing that is not a string in the format', () => {
    for (const bad of [null, undefined, 1, '', '2027-03-01', '2027-03-01T24:00:00.000Z', '2027-13-01T00:00:00.000Z']) {
      expect(instantMs(bad), String(bad)).toBeNaN()
    }
  })
})

describe('Keel’s free month', () => {
  const DAY = 24 * 60 * 60 * 1000
  const plus = (
    iso: string,
    ms: number,
  ) => new Date(Date.parse(iso) + ms).toISOString()
  /** Begins of every kind: over a year end, the 31st, a leap day, either side of midnight UTC. */
  const BEGINS = [
    ['2026-12-20T09:00:00.000Z', '2027-01-20T09:00:00.000Z'],
    ['2027-01-31T23:59:59.999Z', '2027-02-28T23:59:59.999Z'],
    ['2028-01-31T00:00:00.000Z', '2028-02-29T00:00:00.000Z'],
    ['2028-02-29T12:00:00.000Z', '2028-03-29T12:00:00.000Z'],
    ['2027-03-31T00:00:00.000Z', '2027-04-30T00:00:00.000Z'],
  ] as const

  function month(
    began: string,
    now: string,
    extra: { since?: string; free?: string; subscriptions?: StoredSubscription[] } = {},
  ) {
    return decideEntitlement(
      {
        free: extra.free ?? null,
        notEntitledSince: extra.since ?? null,
        freeMonthBeganAt: began,
        subscriptions: extra.subscriptions ?? [],
      },
      at(now),
    )
  }

  it.each(BEGINS)('begun at %s, it entitles until %s and not a millisecond longer', (began, ends) => {
    for (const now of [began, plus(began, DAY), plus(ends, -1)]) {
      expect(month(began, now), now).toEqual({
        state: 'free_month',
        entitled: true,
        until: ends,
        renews: false,
        productId: null,
        removeAfter: null,
      })
    }
    for (const now of [ends, plus(ends, 1), plus(ends, 40 * DAY)]) {
      expect(month(began, now), now).toEqual({
        state: 'free_month_over',
        entitled: false,
        until: ends,
        renews: false,
        productId: null,
        removeAfter: plus(ends, 90 * DAY),
      })
    }
  })

  it.each(BEGINS)(
    'begun at %s, the 90 days count from its end %s, never from a clock older than that',
    (began, ends) => {
      const now = plus(ends, 3 * DAY)
      // No clock, or one left from signing up: from the month's end.
      expect(month(began, now).removeAfter).toBe(plus(ends, 90 * DAY))
      expect(month(began, now, { since: plus(began, -DAY) }).removeAfter).toBe(plus(ends, 90 * DAY))
      expect(month(began, now, { since: '2026-01-01 00:00:00' }).removeAfter).toBe(plus(ends, 90 * DAY))
      // A later clock, set by a start after the month was over or by the day of linking: from that.
      expect(month(began, now, { since: plus(ends, 2 * DAY) }).removeAfter).toBe(plus(ends, 92 * DAY))
      // The clock as the statement leaves it agrees.
      expect(withClock(month(began, now), { notEntitledSince: null, freeMonthBeganAt: began }, at(now))).toEqual(
        month(began, now),
      )
      expect(
        withClock(month(began, now), { notEntitledSince: plus(began, -DAY), freeMonthBeganAt: began }, at(now))
          .removeAfter,
      ).toBe(plus(ends, 90 * DAY))
    },
  )

  it('gives way to the free mark and to a subscription that entitles, inside the month or after it', () => {
    const [began, ends] = BEGINS[0]
    const inside = plus(began, 5 * DAY)
    expect(month(began, inside, { free: 'family' }).state).toBe('free')
    const paid = row({ expiresAt: plus(began, 35 * DAY) })
    expect(month(began, inside, { subscriptions: [paid] })).toMatchObject({ state: 'paying', until: paid.expiresAt })
    expect(month(began, plus(ends, DAY), { subscriptions: [paid] })).toMatchObject({ state: 'paying' })
  })

  it('still counts beside a subscription cancelled or refunded inside it, and then says the month ended', () => {
    const [began, ends] = BEGINS[1]
    const refunded = row({ status: 5, revokedAt: plus(began, 3 * DAY), expiresAt: plus(began, 30 * DAY) })
    const cancelled = row({ status: 2, autoRenew: 0, expiresAt: plus(began, 10 * DAY) })
    for (const subscription of [refunded, cancelled]) {
      expect(month(began, plus(began, 20 * DAY), { subscriptions: [subscription] })).toMatchObject({
        state: 'free_month',
        entitled: true,
        until: ends,
      })
      expect(month(began, plus(ends, DAY), { subscriptions: [subscription] })).toMatchObject({
        state: 'free_month_over',
        until: ends,
        removeAfter: plus(ends, 90 * DAY),
      })
    }
  })

  it('answers the subscription that ended after the month, with its own end', () => {
    const [began, ends] = BEGINS[2]
    const lapsed = row({ status: 2, autoRenew: 0, expiresAt: plus(ends, 30 * DAY) })
    const since = lapsed.expiresAt as string
    expect(month(began, plus(ends, 40 * DAY), { subscriptions: [lapsed], since })).toMatchObject({
      state: 'lapsed',
      until: lapsed.expiresAt,
      removeAfter: plus(since, 90 * DAY),
    })
  })

  it('leaves somebody with no month as before: no end, and the clock alone', () => {
    expect(decide([], '2027-03-01T09:00:00.000Z', { since: '2027-02-01T00:00:00.000Z' })).toMatchObject({
      state: 'lapsed',
      until: null,
      removeAfter: '2027-05-02T00:00:00.000Z',
    })
  })
})
