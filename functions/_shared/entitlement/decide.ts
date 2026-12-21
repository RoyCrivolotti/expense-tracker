/**
 * The entitlement decision from what is stored, with no database, no settings and no call to Apple. Whether a
 * purchase came from the sandbox was settled when it was stored, so the environment is not read here.
 *
 * A row counts only when every field the decision needs is present and well-formed. An unknown status, a date not in
 * the one format (`instant.ts`) or a missing expiry makes the row not entitled: a row nobody can read never opens
 * the door.
 */
import { storedTimeMs } from '../storedTime'
import type { Entitlement } from './entitlement'
import { freeMonthOf } from './freeMonth'
import { instantMs } from './instant'

/** One `apple_subscriptions` row, as stored. Nothing in it is trusted to be well-formed. */
export interface StoredSubscription {
  originalTransactionId: string
  productId: string
  /** Apple's 1 active, 2 expired, 3 billing retry, 4 billing grace period, 5 revoked. */
  status: number
  expiresAt: string | null
  graceExpiresAt: string | null
  autoRenew: number
  inIntroOffer: number
  revokedAt: string | null
}

export interface DecisionInput {
  /** `users.free_reason` */
  free: string | null
  /** `users.not_entitled_since` */
  notEntitledSince: string | null
  /** `users.free_month_began_at`: when Keel's own free month began, or null when none has. */
  freeMonthBeganAt: string | null
  subscriptions: StoredSubscription[]
}

const DAY_MS = 24 * 60 * 60 * 1000
/** How long past its expiry an active subscription with auto-renew on is still believed, in case a renewal was missed. */
const RENEWING_MS = DAY_MS
const REMOVE_AFTER_MS = 90 * DAY_MS
const KNOWN_STATUSES: ReadonlySet<unknown> = new Set([1, 2, 3, 4, 5])

type Period = Omit<Entitlement, 'removeAfter'>

const FREE: Entitlement = {
  state: 'free',
  entitled: true,
  until: null,
  renews: false,
  productId: null,
  removeAfter: null,
}
const NEVER: Period = { state: 'lapsed', entitled: false, until: null, renews: false, productId: null }

/**
 * The free mark wins; then a subscription that entitles; then Keel's free month while it runs, even beside a subscription
 * cancelled or refunded inside it. Not entitled, the one that ended last is answered: the free month's end beats a
 * subscription that ended before it. With neither, `lapsed` with no product and no end.
 */
export function decideEntitlement(
  input: DecisionInput,
  now: Date,
): Entitlement {
  if (input.free !== null) return FREE
  const periods = input.subscriptions.map((s) => periodOf(s, now.getTime()))
  const paid = periods.length === 0 ? NEVER : periods.reduce(better)
  const month = monthPeriod(input.freeMonthBeganAt, now)
  const best = paid.entitled || month === null ? paid : month.entitled || endMs(month) >= endMs(paid) ? month : paid
  return { ...best, removeAfter: best.entitled ? null : removeAfterOf(clockOf(input.notEntitledSince, input, now)) }
}

/** Keel's free month as a period: entitled while it runs, and over from its end on. Null when none began. */
function monthPeriod(
  beganAt: string | null,
  now: Date,
): Period | null {
  const month = freeMonthOf(beganAt, now)
  if (month.state === 'none') return null
  const running = month.state === 'running'
  return {
    state: running ? 'free_month' : 'free_month_over',
    entitled: running,
    until: month.ends,
    renews: false,
    productId: null,
  }
}

/**
 * When the person stopped being entitled, as `removeAfter` counts from it: the clock, or the end of a free month that is
 * over when that is later or the clock is empty. Nothing writes the clock at the moment the month ends, and a clock left
 * from before it (sign-up) must not make the date earlier.
 */
function clockOf(
  since: string | null,
  { freeMonthBeganAt }: Pick<DecisionInput, 'freeMonthBeganAt'>,
  now: Date,
): string | null {
  const month = freeMonthOf(freeMonthBeganAt, now)
  if (month.state !== 'over') return since
  const clock = storedTimeMs(since)
  return Number.isNaN(clock) || clock < storedTimeMs(month.ends) ? month.ends : since
}

/** Entitled beats not; then the later end beats the earlier, a row with no end coming last. */
function better(
  a: Period,
  b: Period,
): Period {
  if (a.entitled !== b.entitled) return a.entitled ? a : b
  return endMs(b) > endMs(a) ? b : a
}

function endMs(period: Period): number {
  const ms = instantMs(period.until)
  return Number.isNaN(ms) ? -Infinity : ms
}

function periodOf(
  s: StoredSubscription,
  now: number,
): Period {
  if (!isReadable(s)) return { state: 'lapsed', entitled: false, until: null, renews: false, productId: s.productId }
  const expires = instantMs(s.expiresAt)
  const revoked = s.revokedAt === null ? Infinity : instantMs(s.revokedAt)
  if (s.status === 5 || revoked <= now) {
    return { state: 'refunded', entitled: false, until: s.revokedAt, renews: false, productId: s.productId }
  }
  if (s.status === 1) return activePeriod(s, expires, now)
  if (s.status === 3 || s.status === 4) return paymentFailedPeriod(s, expires, now)
  return { state: 'lapsed', entitled: false, until: s.expiresAt, renews: false, productId: s.productId }
}

function isReadable(s: StoredSubscription): boolean {
  return (
    KNOWN_STATUSES.has(s.status) &&
    isFlag(s.autoRenew) &&
    isFlag(s.inIntroOffer) &&
    !Number.isNaN(instantMs(s.expiresAt)) &&
    (s.revokedAt === null || !Number.isNaN(instantMs(s.revokedAt)))
  )
}

/** Apple could not take the payment: entitled in its grace period, not once grace is over or when there is none. */
function paymentFailedPeriod(
  s: StoredSubscription,
  expires: number,
  now: number,
): Period {
  const renews = s.autoRenew === 1
  const grace = instantMs(s.graceExpiresAt)
  if (s.status === 4 && now < grace) {
    return { state: 'grace', entitled: true, until: s.graceExpiresAt, renews, productId: s.productId }
  }
  const until = grace > expires ? s.graceExpiresAt : s.expiresAt
  return { state: 'billing_retry', entitled: false, until, renews, productId: s.productId }
}

/** Apple says active: paid or free month before the expiry, `renewing` for a day after it while auto-renew is on. */
function activePeriod(
  s: StoredSubscription,
  expires: number,
  now: number,
): Period {
  const renews = s.autoRenew === 1
  if (now < expires) {
    return {
      state: s.inIntroOffer === 1 ? 'trial' : 'paying',
      entitled: true,
      until: s.expiresAt,
      renews,
      productId: s.productId,
    }
  }
  if (renews && now < expires + RENEWING_MS) {
    return { state: 'renewing', entitled: true, until: s.expiresAt, renews, productId: s.productId }
  }
  return { state: 'lapsed', entitled: false, until: s.expiresAt, renews: false, productId: s.productId }
}

function isFlag(value: unknown): boolean {
  return value === 0 || value === 1
}

function removeAfterOf(notEntitledSince: string | null): string | null {
  const since = storedTimeMs(notEntitledSince)
  return Number.isNaN(since) ? null : new Date(since + REMOVE_AFTER_MS).toISOString()
}

/**
 * The moment access ended, which is what the clock is set to: the end that passed (a free month's, a paid period's,
 * grace's, a refund's), or `now` when there is none or it has not passed.
 */
export function accessEndedAt(
  entitlement: Partial<Pick<Entitlement, 'until'>>,
  now: Date,
): Date {
  const until = instantMs(entitlement.until)
  return until < now.getTime() ? new Date(until) : now
}

/**
 * The entitlement as it reads once the clock statement has run on a clock that read `notEntitledSince`: cleared while
 * entitled, set to when access ended if it was not set, else left alone.
 */
export function withClock(
  entitlement: Entitlement,
  input: Pick<DecisionInput, 'notEntitledSince' | 'freeMonthBeganAt'>,
  now: Date,
): Entitlement {
  if (entitlement.entitled) return entitlement
  const since = input.notEntitledSince ?? accessEndedAt(entitlement, now).toISOString()
  return { ...entitlement, removeAfter: removeAfterOf(clockOf(since, input, now)) }
}
