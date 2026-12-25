/**
 * What Settings, Account says of the subscription, in a part of its own under who is signed in: its name, what it means,
 * one way on, and how full the egg is. The words are the ones Roy approved, every date with its year.
 */
import type { Entitlement, FreeMonth } from '#src/data/accessApi.ts'
import { dayOf, dayPassed as gone } from '../dayWords'
import { nextPayment, withRemoval, type Removal } from './settingDays'
import { signInThere, type Act, type Place } from './subscriptionWords'

export interface SettingWords {
  name: string
  /** One paragraph each. */
  text: readonly string[]
  /** The one way on, and whether it is the thing to do (filled) or only there (outlined). */
  act?: { act: Act; main: boolean }
  /** How full the egg is, 0 to 1; null draws none, where Keel cannot say. */
  egg: number | null
  /** A warning, in the yellow box. */
  warn: boolean
}

const LOOK = 'so you can look and export, but not add or change anything.'

/** No plan's name where the server does not say it (`plan` null): never a wrong one. */
const planName = (plan: Entitlement['plan']) =>
  plan === 'monthly' ? 'Keel monthly' : plan === 'yearly' ? 'Keel yearly' : 'Keel subscription'

/** The share of a span left at `now`, from 1 at its start to 0 at its end. */
const shareLeft = (
  from: number,
  to: number,
  now: number,
) => (to > from ? Math.min(1, Math.max(0, (to - now) / (to - from))) : 0)

/** Not entitled, and why: the reason first, then where to subscribe. */
function withoutOne(
  reason: string,
  place: Place,
): SettingWords {
  if (place.inApp)
    return {
      name: 'No subscription',
      text: [`${reason}, ${LOOK}`],
      act: { act: 'subscribe', main: true },
      egg: 0,
      warn: false,
    }
  // " Sign in there with Google (…), as you did here." reads on from "open the app" as "and sign in there with …".
  const there = signInThere(place.first)
  const open = there ? `open the Keel iPhone app and s${there.slice(2)}` : 'open the Keel iPhone app.'
  return {
    name: 'No subscription',
    text: [`${reason}. To subscribe, ${open}`],
    act: { act: 'subscribed', main: false },
    egg: 0,
    warn: false,
  }
}

/** When the free month ends, and how full the egg is: the share of days left needs the month's begin, which the server says. */
function monthSpan(
  until: string | null | undefined,
  month: FreeMonth | undefined,
  now: number,
): { ends: string | null; egg: number | null } {
  const running = month && month.state !== 'none' ? month : null
  const ends = until ?? running?.ends ?? null
  const began = running ? Date.parse(running.began) : Number.NaN
  const end = ends ? Date.parse(ends) : Number.NaN
  return { ends, egg: Number.isNaN(began) || Number.isNaN(end) ? null : shareLeft(began, end, now) }
}

/** Its day passed before the server said the month is over: nothing to choose or wait for, only what it was. */
const freeMonthGone = (
  ends: string,
  egg: number | null,
  place: Place,
): SettingWords => ({
  name: 'Free month',
  text: [`Your free month ended on ${dayOf(ends)}.`],
  ...(place.inApp ? { act: { act: 'see-plans', main: false } as const } : {}),
  egg,
  warn: false,
})

function freeMonthWords(
  { until }: Entitlement,
  month: FreeMonth | undefined,
  now: number,
  place: Place,
): SettingWords {
  const { ends, egg } = monthSpan(until, month, now)
  if (ends && gone(ends, now)) return freeMonthGone(ends, egg, place)
  const until_ = ends ? `Until ${dayOf(ends)}. ` : ''
  if (!place.inApp)
    return {
      name: 'Free month',
      text: [
        `${until_}After that you need a subscription to add or change anything. You buy it in the Keel iPhone app.`,
      ],
      egg,
      warn: false,
    }
  return {
    name: 'Free month',
    text: [
      `${until_}After that you need a subscription to add or change anything.`,
      'If you subscribe earlier, you pay from that day and lose the free days left.',
    ],
    act: { act: 'see-plans', main: false },
    egg,
    warn: false,
  }
}

const MANAGE = { act: 'manage', main: false } as const

/** While the person may write. */
function entitledWords(
  entitlement: Entitlement,
  month: FreeMonth | undefined,
  now: number,
  place: Place,
): SettingWords {
  const { state, until, renews, plan } = entitlement
  if (state === 'free')
    return { name: 'Free access', text: ['This account doesn’t need a subscription.'], egg: 1, warn: false }
  if (state === 'free_month') return freeMonthWords(entitlement, month, now, place)
  if (state === 'grace')
    return {
      name: 'Apple couldn’t take your payment',
      text: [
        !until
          ? 'Everything still works for now. Update how you pay in your Apple account.'
          : gone(until, now)
            ? `Everything worked until ${dayOf(until)}.`
            : `Everything still works until ${dayOf(until)}. Before then, update how you pay in your Apple account.`,
      ],
      act: { act: 'manage', main: true },
      egg: 1,
      warn: true,
    }
  if (renews === false && until) {
    return {
      name: `${planName(plan)}, cancelled`,
      text: [
        gone(until, now)
          ? `Everything worked until ${dayOf(until)}.`
          : `Everything works until ${dayOf(until)}. After that you can look and export, but not add or change anything.`,
      ],
      act: MANAGE,
      // Paid for until its end. The period's start is not stored, and subtracting a month or a year from the end is not
      // exact (a plan changed mid-period, a month's last day), so the egg stays full rather than empty over a guess.
      egg: 1,
      warn: false,
    }
  }
  return { name: planName(plan), text: until ? [nextPayment(state, until, now)] : [], act: MANAGE, egg: 1, warn: false }
}

/** While the person may not write, by why. */
function barredWords(
  entitlement: Entitlement,
  place: Place,
  removal: Removal | null,
  now: number,
): SettingWords | null {
  const words = barredReason(entitlement, place)
  return words && removal ? withRemoval(words, removal, now, place) : words
}

function barredReason(
  { state, until }: Entitlement,
  place: Place,
): SettingWords | null {
  switch (state) {
    case 'free_month_over':
      return withoutOne(until ? `Your free month ended on ${dayOf(until)}` : 'Your free month is over', place)
    case 'refunded':
      return withoutOne(until ? `Apple refunded it on ${dayOf(until)}` : 'Apple refunded it', place)
    case 'lapsed':
      return withoutOne(
        until ? `Your subscription ended on ${dayOf(until)}` : 'Keel is read-only without a subscription',
        place,
      )
    case 'billing_retry':
      return {
        name: 'Apple couldn’t take your payment',
        text: ['You can look and export. Update how you pay in your Apple account, and everything works again.'],
        act: { act: 'manage', main: true },
        egg: 0,
        warn: true,
      }
    default:
      return null
  }
}

export const CANT_CHECK: SettingWords = {
  name: 'Keel can’t check right now',
  text: ['Your subscription may be fine. Until Keel can check it, you can’t add or change anything.'],
  act: { act: 'try-again', main: false },
  egg: null,
  warn: false,
}

export const OFFLINE: SettingWords = {
  name: 'You’re offline',
  text: ['Connect to the internet to see your subscription.'],
  egg: null,
  warn: false,
}

/**
 * What the part says, from the server's answer (`entitlement` undefined: it could not be read), the clock and the day the
 * ledger may be removed (`removal`, null when there is none to name).
 */
export function settingWords(
  entitlement: Entitlement | undefined,
  month: FreeMonth | undefined,
  now: number,
  place: Place,
  removal: Removal | null = null,
): SettingWords {
  if (!entitlement) return CANT_CHECK
  // Only the server's yes entitles: an answer that leaves it out is no yes.
  if (entitlement.entitled === true) return entitledWords(entitlement, month, now, place)
  return barredWords(entitlement, place, removal, now) ?? CANT_CHECK
}
