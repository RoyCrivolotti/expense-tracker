import { wasRefused, type ApiError } from '#src/data/apiClient.ts'
import { paymentDirection } from '#src/domain/capture/direction.ts'
import { shortDayLabel } from '../format'
import type { ReviewView } from './reviewFields'
import { weekdayDay } from './reviewFormat'
import { announcedOn, notYetCharged, rowTitle, rowWhen } from './reviewRowText'
import type { Asked } from './samePair'

/** The time that tells two payments of one day apart, when both have one. */
const timeIn = (
  view: ReviewView,
  other: ReviewView,
) => (view.date === other.date && view.time && other.time ? view.time : null)

/** "Keeps the charge of 2 Dec", "Keeps the payment of 2 Dec" for money received, "Keeps your entry Coaching". */
export function keepsLine({ goes, kept, entry }: Asked): string {
  if (entry) return `Keeps your entry ${entry.description}`
  const what = paymentDirection(kept.type) === 'in' ? 'payment' : 'charge'
  const time = timeIn(kept, goes)
  return `Keeps the ${what} of ${shortDayLabel(kept.date)}${time ? `, ${time}` : ''}`
}

/** What the message after a yes says: `name` is the kept payment's, which may just have taken the other's. */
export const removedText = (
  name: string,
  date: string,
) => `Duplicate removed\nKept ${name}, ${shortDayLabel(date)}`

export const DIFFERENT_TEXT = 'Kept as two payments'

const itemName = (view: ReviewView) => `${rowTitle(view).long} of ${shortDayLabel(view.date)}`

/** The two items of a question, for the buttons as a screen reader says them. */
export const itemNames = ({ goes, kept, entry }: Asked) =>
  `${itemName(goes)} and ${entry ? `your entry ${entry.description}` : itemName(kept)}`

/**
 * What sits under the amount of a payment drawn with another one, so that the day the question names can be found: the
 * day itself, never "Today", or the time when the two share a day. A bill's notice gives the day it came, as its charge is on the day it named.
 */
export function pairedWhen(
  view: ReviewView,
  other: ReviewView | null,
  today: string,
): string {
  if (notYetCharged(view, today)) return rowWhen(view, 'card', today)
  return (other && timeIn(view, other)) ?? weekdayDay(announcedOn(view) ?? view.date)
}

function whyNotSaved(error: unknown): string {
  if (!wasRefused(error)) return 'It did not reach the server. Answer again.'
  const { code } = ((error as ApiError).body ?? {}) as { code?: unknown }
  // The list is read again after any refusal, and asks about the bill then.
  return code === 'card-bill'
    ? 'This may be a card bill. Answer that first.'
    : 'One of the two has changed since you saw it.'
}

/** An answer the server did not take: both items are as they were. */
export const notSavedText = (error: unknown) => `Answer not saved\n${whyNotSaved(error)}`
