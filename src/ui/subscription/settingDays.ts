/**
 * Settings, Account, Subscription: what it says of a day the server gave, on either side of today, and of the day the
 * ledger may be removed, in the Dashboard's own words.
 */
import type { Entitlement } from '#src/data/accessApi.ts'
import { dayOf } from '../dayWords'
import { keepsUntil, removalCard } from './removalWords'
import type { SettingWords } from './settingWords'
import { nearRemoval, type Barred } from './standing'
import type { Place } from './subscriptionWords'

/**
 * Said only of a renewal the server has not heard of yet, the one state in which the page asks Apple again
 * (`useRefreshWhileRenewing`). Elsewhere a day that has passed is said in the past and nothing more.
 */
export const CHECKING = 'Keel is checking with Apple.'

/** The day the ledger may be removed, while the daily removal is on (`useStanding`), and why she may not write. */
export interface Removal {
  barred: Barred
  removeAfter: string
}

/** Whether the server's day has passed: a sentence about it is then said in the past. At its very moment it has not. */
export const gone = (
  iso: string,
  now: number,
) => Date.parse(iso) < now

/** The next payment Apple takes: the first one for a trial. Past its day, it was due. */
export function nextPayment(
  state: Entitlement['state'],
  until: string,
  now: number,
): string {
  const day = dayOf(until)
  if (state === 'trial') return gone(until, now) ? `First payment was due on ${day}.` : `First payment on ${day}.`
  if (!gone(until, now)) return `Renews on ${day}.`
  return state === 'renewing' ? `Renewal was due on ${day}. ${CHECKING}` : `Renewal was due on ${day}.`
}

/**
 * What the Dashboard says of the day the ledger may be removed, in its own words (`removalWords.ts`), said after why she
 * may not write: the card's within 30 days of it, its quiet line before.
 */
export function withRemoval(
  words: SettingWords,
  { barred, removeAfter }: Removal,
  now: number,
  place: Place,
): SettingWords {
  if (!nearRemoval(removeAfter, now))
    return { ...words, text: [...words.text, keepsUntil(removeAfter, barred.why === 'payment-failed')] }
  const card = removalCard(barred, removeAfter, now, place)
  return { ...words, text: [...words.text, `${card.title}. ${card.text}`], warn: true }
}
