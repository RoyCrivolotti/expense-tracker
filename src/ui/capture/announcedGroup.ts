import type { ReviewView } from './reviewFields'
import { countsToday } from './reviewToday'

/** A payment announced for a day still to come on `today`: listed, not counted, and kept apart below the rest. */
export const waitsForDay = (
  view: ReviewView,
  today: string,
): boolean => !countsToday(view.rec, today)

/** Whether a payment goes in the announced group: one still to come that is not half of a "Same payment?" pair. */
function apartOf(
  under: ReadonlyMap<string, string>,
  today: string,
) {
  const tied = new Set([...under.keys(), ...under.values()])
  return (v: ReviewView) => waitsForDay(v, today) && !tied.has(v.rec.id)
}

/**
 * The list in the order the card, its sheet and the review view's pager walk it: every payment waiting now as the
 * list gave it, then the payments announced for a day still to come, soonest first. A payment in a "Same payment?"
 * pair keeps its place beside the other, whichever it is.
 */
export function aheadLast(
  views: readonly ReviewView[],
  under: ReadonlyMap<string, string>,
  today: string,
): ReviewView[] {
  const apart = apartOf(under, today)
  const ahead = views.filter(apart).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return [...views.filter((v) => !apart(v)), ...ahead]
}

/** The rows the card shows, in `aheadLast` order, cut where the announced group at their foot begins. */
export function splitAhead(
  views: readonly ReviewView[],
  under: ReadonlyMap<string, string>,
  today: string,
): { now: ReviewView[]; ahead: ReviewView[] } {
  const apart = apartOf(under, today)
  let first = views.length
  while (first > 0 && apart(views[first - 1]!)) first -= 1
  return { now: views.slice(0, first), ahead: views.slice(first) }
}
