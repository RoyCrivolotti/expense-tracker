import { paymentDirection } from './direction'
import type { SuggestedType } from './types'

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** "14 Dec" for `2026-12-14`, the same in every time zone. The day as written when it is not one. */
function dayOf(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? DAY.format(new Date(Date.UTC(y, m - 1, d))) : iso
}

/**
 * How a payment the bank announced for a later day is named, on the review row and in a notification alike:
 * "Announced, due 14 Dec", or "Announced, arrives 14 Dec" for money coming in.
 */
export function announcedText(
  type: SuggestedType | null,
  day: string,
): string {
  return `Announced, ${paymentDirection(type) === 'in' ? 'arrives' : 'due'} ${dayOf(day)}`
}
