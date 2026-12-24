/**
 * Where the person's subscription stands, as the screens say it: worked out from the server's answer and the clock, and
 * nothing else. The server decides who may write (docs/SUBSCRIPTIONS.md); this only chooses what to tell them, so a state
 * it does not know is never taken for a better one.
 */
import type { Entitlement } from '#src/data/accessApi.ts'

const DAY_MS = 24 * 60 * 60 * 1000
/** The free month's warning shows in its last week, and not before (it never comes up by itself before then). */
export const LAST_WEEK_MS = 7 * DAY_MS
/** The card that offers the export comes this many days before the ledger may be removed. */
export const NEAR_REMOVAL_DAYS = 30

/** Why the person may not write. `on` is the day it happened, null when the server gave none. */
export type Barred =
  | { why: 'month-over'; on: string | null }
  | { why: 'ended'; on: string }
  | { why: 'refunded'; on: string | null }
  /** Apple could not take a payment and its grace is over: the subscription is still there. */
  | { why: 'payment-failed' }
  /** No free month and never a subscription: Apple's reviewer, and people from before the free month. */
  | { why: 'never' }

export type Standing =
  /** Nothing to say: free access, paying, a cancelled subscription with time left, or a free month before its last week. */
  | { kind: 'quiet' }
  /** The free month's last week: everything still works. */
  | { kind: 'last-week'; ends: string }
  /** Apple could not take a payment and is still in its grace: everything still works until `until`. */
  | { kind: 'grace'; until: string }
  /** The server could not say: read-only, and never shown as having no subscription. */
  | { kind: 'cant-check' }
  /** Read-only. `removeAfter` is the day the ledger may be removed, null when it never is. */
  | { kind: 'barred'; barred: Barred; removeAfter: string | null }

const QUIET: Standing = { kind: 'quiet' }

const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN)

/** Why a person who may not write may not, by the server's state. */
function barredBy(entitlement: Entitlement): Barred | null {
  const on = entitlement.until ?? null
  switch (entitlement.state) {
    case 'free_month_over':
      return { why: 'month-over', on }
    case 'refunded':
      return { why: 'refunded', on }
    case 'billing_retry':
      return { why: 'payment-failed' }
    case 'lapsed':
      // With no end there was nothing that ended: neither a free month nor a subscription.
      return on === null ? { why: 'never' } : { why: 'ended', on }
    default:
      return null
  }
}

/** What there is to say while the person may write: only a warning of what is coming. */
function whileItWorks(
  { state, until }: Entitlement,
  now: number,
): Standing {
  if (!until) return QUIET
  if (state === 'grace') return { kind: 'grace', until }
  if (state === 'free_month' && now >= time(until) - LAST_WEEK_MS) return { kind: 'last-week', ends: until }
  return QUIET
}

/**
 * `entitlement` undefined is an answer whose server could not read it. `removable` is false for an account the daily
 * removal never touches (Apple's reviewer), which is then never told of a day its ledger goes.
 */
export function standingOf(
  entitlement: Entitlement | undefined,
  now: number,
  removable = true,
): Standing {
  if (!entitlement) return { kind: 'cant-check' }
  if (entitlement.entitled === true) return whileItWorks(entitlement, now)
  const barred = barredBy(entitlement)
  if (!barred) return { kind: 'cant-check' }
  const removeAfter = removable && !Number.isNaN(time(entitlement.removeAfter)) ? entitlement.removeAfter! : null
  return { kind: 'barred', barred, removeAfter }
}

/** The calendar day of `at` where the person is, as a count of days, so two days can be told apart by subtracting. */
function localDay(at: number): number {
  const day = new Date(at)
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / DAY_MS
}

/**
 * How many days from today to the day the ledger may be removed, counted in the person's own calendar: 1 on the day
 * before, 0 on the day itself, below 0 after it.
 */
export const daysUntil = (
  iso: string,
  now: number,
): number => localDay(time(iso)) - localDay(now)

/** Whether the card about the ledger's removal stands in for the reason: from 30 days before the day. */
export const nearRemoval = (
  removeAfter: string | null,
  now: number,
): boolean => removeAfter !== null && daysUntil(removeAfter, now) <= NEAR_REMOVAL_DAYS
