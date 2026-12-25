import { chipsAboveHint, phoneChipsRest, restNote, type RestYear } from './heroRestYear'

/** What the line under the chart says where the scenarios' chips are above it, not under it. */
const CHIPS_ABOVE_HINT = 'The values in the chips above are for the last year, or for the year you point at.'

/** A phone's line under the chart, with the chips above that stay on where each plan ends. */
function phoneChipsHint(calendar: { origin: string; rest: RestYear } | null): string {
  const rest = calendar
    ? phoneChipsRest(calendar.rest, calendar.origin)
    : 'The values in the chips above are for the last year.'
  return `Tap or hover the chart to compare values by year. ${rest}`
}

/**
 * What the hero's legend says and does around its rows, by where the scenarios' chips are. A wide screen's chips read
 * the year pointed at, so the legend under them says so. A phone's stay where each plan ends, and its list reads the
 * year while there is one, with a button that lets go of it. With no chips the rows say which year they rest on.
 */
export function heroLegendWords({
  chipsAbove,
  narrow,
  calendar,
  onClearYear,
}: {
  chipsAbove: boolean
  narrow: boolean
  calendar: { origin: string; rest: RestYear } | null
  onClearYear: () => void
}) {
  const origin = calendar ? { calendarOrigin: calendar.origin } : {}
  if (chipsAbove && narrow)
    return { ...origin, chipsAbove: true, hint: phoneChipsHint(calendar), whileRead: { onClear: onClearYear } }
  if (chipsAbove)
    return {
      ...origin,
      chipsAbove: true,
      hint: calendar ? chipsAboveHint(calendar.rest, calendar.origin) : CHIPS_ABOVE_HINT,
    }
  return calendar ? { ...origin, restNote: restNote(calendar.rest, calendar.origin) } : {}
}
