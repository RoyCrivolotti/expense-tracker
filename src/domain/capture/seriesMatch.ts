import { daysBetween } from '../engine/dates'
import { groupTransactions } from '../engine/recurringDetect'
import { type OccurrenceGroup, usualAmount } from '../engine/recurringTypes'
import { type StoppedSeries, awaitedDates } from '../engine/recurringUpcoming'
import type { Transaction } from '../types'
import { canMatch } from './duplicate'
import { type Candidate, type PushToMatch, type SeriesFit, candidatesOf, dueFor, fitOf } from './seriesFit'
import { SERIES_MATCH_DAYS } from './seriesWindow'
import { foldTitle } from './text'

export { SERIES_MATCH_DAYS }
export type { PushToMatch, SeriesFit }

/**
 * What a waiting push may be, as far as the monthly series say. Only ever a hint for review: nothing here adds a row.
 *
 * - `none`: no series fits, and the push behaves as it would without the match. `usualCents` is set when the votes
 *   name a monthly series of one fixed price and the push is at another (`usualPriceOf`): the name is then likely
 *   wrong for this payment, and one tap must not add it.
 * - `series`: exactly one series fits, on the push's account, and the votes do not name it differently.
 * - `choose`: two or more fit, or one fits while the series the votes name is due as well. They are offered side by
 *   side and none is preferred.
 * - `moved`: exactly one fits, but it is paid from another account: "moved it?".
 * - `renamed`: exactly one fits on the push's account, but the votes name it differently, likely its old name.
 */
export type SeriesHint =
  | { kind: 'none'; usualCents?: number }
  | { kind: 'series'; series: SeriesFit }
  | { kind: 'choose'; series: SeriesFit[] }
  | { kind: 'moved'; series: SeriesFit; pushAccountId: number }
  | { kind: 'renamed'; series: SeriesFit; votedDescription: string }

const NO_HINT: SeriesHint = { kind: 'none' }

/** The live monthly series currently named `name`, on `accountId` or on any account when it is null. */
function seriesNamed(
  candidates: readonly Candidate[],
  name: string,
  accountId: number | null,
): Candidate[] {
  const folded = foldTitle(name)
  return candidates.filter(
    ({ series }) =>
      (accountId === null || series.group.key.accountId === accountId) && foldTitle(series.group.label) === folded,
  )
}

/**
 * The hint for a push that fits one series while the votes give its bank text another name.
 *
 * A name that is no live series is most likely the fit's old name. A name that is one means the bank text stands for
 * both, and the charge that is due at this price is the likelier reading than the other series changing its price to
 * this one's, away from its own day. Only when the voted series is due too (a price change landing on the fit's price
 * the week both are charged) can the two not be told apart, and the person picks.
 */
function againstVotes(
  push: PushToMatch,
  fit: SeriesFit,
  voted: string,
  candidates: readonly Candidate[],
  open: (fit: SeriesFit) => boolean,
): SeriesHint {
  const rivals = seriesNamed(candidates, voted, push.accountId)
  if (rivals.length === 0) return { kind: 'renamed', series: fit, votedDescription: voted }
  const alsoDue = rivals.flatMap((rival) => {
    const due = dueFor(push, rival)
    return due && open(due) ? [due] : []
  })
  return alsoDue.length > 0 ? { kind: 'choose', series: [fit, ...alsoDue] } : { kind: 'series', series: fit }
}

/** Whether the series still waits for a charge around `date`: past its awaited days it has stopped being charged. */
function stillCharged(
  { series }: Candidate,
  date: string,
): boolean {
  return awaitedDates(series).some((awaited) => daysBetween(awaited, date) <= SERIES_MATCH_DAYS)
}

/**
 * What the series the votes name usually costs, when this push fits no series and costs something else: every series
 * of that name still being charged has a usual amount (`usualAmount`), and this push equals none of their newest
 * charges. A shop's orders saved under the name of its monthly membership, or the first charge of a second
 * subscription under a shared bank name, look like this. A bill that changes every month does not, nor does a push at
 * a price the series has just been charged, on whatever day. Null when nothing says the name is at an unusual price.
 */
function usualPriceOf(
  push: PushToMatch,
  candidates: readonly Candidate[],
): number | null {
  const voted = push.votedDescription?.trim() ?? ''
  if (voted === '') return null
  const named = seriesNamed(candidates, voted, push.accountId).filter((c) => stillCharged(c, push.localDate))
  const usual = named.map(({ series }) => usualAmount(series.group))
  const charged = named.flatMap(({ series }) => series.group.newestAmounts.map(Math.abs))
  if (named.length === 0 || usual.includes(null) || charged.includes(push.amountCents ?? -1)) return null
  return usual[0] ?? null
}

/** No fit: nothing to say, unless the votes name a fixed-price series this push is not the price of. */
function unfitted(
  push: PushToMatch,
  candidates: readonly Candidate[],
): SeriesHint {
  const usualCents = usualPriceOf(push, candidates)
  return usualCents === null ? NO_HINT : { kind: 'none', usualCents }
}

function hintOf(
  push: PushToMatch,
  fits: SeriesFit[],
  candidates: readonly Candidate[],
  open: (fit: SeriesFit) => boolean,
): SeriesHint {
  if (fits.length === 0) return unfitted(push, candidates)
  if (fits.length > 1) return { kind: 'choose', series: fits }
  const fit = fits[0]!
  if (push.accountId !== null && fit.accountId !== push.accountId) {
    return { kind: 'moved', series: fit, pushAccountId: push.accountId }
  }
  const voted = push.votedDescription?.trim() ?? ''
  if (voted !== '' && foldTitle(voted) !== foldTitle(fit.description)) {
    return againstVotes(push, fit, voted, candidates, open)
  }
  return { kind: 'series', series: fit }
}

export interface MatchOptions {
  stopped?: StoppedSeries
  groups?: readonly OccurrenceGroup[]
  /**
   * For a caller that sees less than the device does (the server, which knows neither the series the person stopped
   * on a device nor which payments that device holds): nothing it cannot vouch for may take a hint away. A charge
   * another payment took still counts for this one, since the device may not hold the other. It can only add hints.
   */
  cautious?: boolean
}

/** One month's charge of a series: the series and the usual date it stands in for. */
const chargeOf = (fit: SeriesFit) => `${fit.seriesKey}|${fit.usualDate}`

/** Older pushes first, so of two charges in one month the first takes the series. */
function byArrival(
  a: PushToMatch,
  b: PushToMatch,
): number {
  return a.localDate.localeCompare(b.localDate) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

/**
 * What each waiting push may be among the monthly series the recurring card reminds about. Worked out fresh on every
 * read and never stored, so a renamed series, a new bank text or a changed price is never held against a stale link.
 *
 * A push fits a series when it moves money the same way, its amount equals the series' newest charge to the cent, its
 * date is within `SERIES_MATCH_DAYS` of the nearest usual day (so the 30th and the 2nd are near), and no logged charge
 * answers for that usual day yet. A stopped series fits nothing, nor does one that has missed the charges it waits for.
 * Two pushes cannot both take one month's charge of a series: the older one does, and the newer falls to whatever else
 * fits it, so a charge taken twice in a month gets a hint once and the second goes to review as any other payment. A
 * push still waiting from last month takes only last month's charge, never this month's.
 *
 * `groups` are the series, built from `transactions` when absent, as the recurring card builds them. Rows in
 * `transactions` of a series' identity also count as logged charges, so a row logged since the series was built still
 * answers for its date. Pushes the match cannot read (no amount, no direction, another currency) get no hint.
 */
export function matchPushesToSeries(
  pushes: readonly PushToMatch[],
  transactions: readonly Transaction[],
  options: MatchOptions = {},
): Map<string, SeriesHint> {
  const groups = options.groups ?? groupTransactions([...transactions])
  const candidates = candidatesOf(groups, transactions, options.stopped ?? {})
  const cautious = options.cautious === true
  const taken = new Set<string>()
  const open = (fit: SeriesFit) => cautious || !taken.has(chargeOf(fit))
  const hints = new Map<string, SeriesHint>()
  for (const push of [...pushes].sort(byArrival)) {
    if (!canMatch(push)) {
      hints.set(push.id, NO_HINT)
      continue
    }
    const fits: SeriesFit[] = []
    for (const candidate of candidates) {
      const fit = fitOf(push, candidate)
      if (fit && open(fit)) fits.push(fit)
    }
    const hint = hintOf(push, fits, candidates, open)
    if (hint.kind !== 'none' && hint.kind !== 'choose') taken.add(chargeOf(hint.series))
    hints.set(push.id, hint)
  }
  return hints
}
