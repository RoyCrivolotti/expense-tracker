/**
 * The monthly series a waiting push is matched against, and when a push stands in for a charge of one: the parts
 * `matchPushesToSeries` (`seriesMatch.ts`) puts together.
 */
import { countsAsOccurrence, groupKeyString, occurrenceKey } from '../engine/recurringDetect'
import { daysFromUsual, nearestUsualDate } from '../engine/recurringPredict'
import type { OccurrenceGroup } from '../engine/recurringTypes'
import {
  type MonthlySeries,
  type StoppedSeries,
  awaitedDates,
  chargeLoggedFor,
  isStopped,
  monthlySeriesOf,
} from '../engine/recurringUpcoming'
import type { Transaction, TxnType } from '../types'
import { type PagePayment, paymentDirection, rowDirection } from './duplicate'
import { SERIES_MATCH_DAYS } from './seriesWindow'

/** A waiting push, as the match needs it. */
export interface PushToMatch extends PagePayment {
  /** The account the push's card is linked to, or null when the push did not say. */
  accountId: number | null
  /**
   * The description capture's votes give this push's bank text at its price, or null when there are none. Votes at
   * any price may stand in. A voted name that differs from the one fitting series turns the hint into a "renamed?"
   * question, unless the voted name is itself a live series: one bank text then stands for both, and the push is the
   * one that is due at its price. Only when the voted series is due as well is the person asked which.
   */
  votedDescription: string | null
}

/** A monthly series a push fits, with what a review form fills in from it. */
export interface SeriesFit {
  /** The series' identity, as `groupKeyString` writes it and the recurring card keys its rows. */
  seriesKey: string
  /** The series' current name: its newest charge's description. */
  description: string
  accountId: number
  categoryId: number
  type: TxnType
  /**
   * The series' newest charge. The push's amount equals it to the cent, except for a series offered in a choice
   * because the person's own name for the merchant is due too, which may have changed its price.
   */
  amountCents: number
  /** The usual date the push stands in for. */
  usualDate: string
  /** Days from that usual date to the push; negative when the push came early. */
  daysFromUsual: number
}

/** A live monthly series, with every charge of it that is logged. */
export interface Candidate {
  series: MonthlySeries
  seriesKey: string
  /** Every logged charge of the series: its own dates, plus rows of its identity the series has not been rebuilt with. */
  logged: string[]
}

/** The logged dates of each series identity in `transactions`, for a series that was built before they were logged. */
function loggedByKey(transactions: readonly Transaction[]): Map<string, string[]> {
  const byKey = new Map<string, string[]>()
  for (const txn of transactions) {
    if (!countsAsOccurrence(txn)) continue
    const key = occurrenceKey(txn)
    const dates = byKey.get(key)
    if (dates) dates.push(txn.date)
    else byKey.set(key, [txn.date])
  }
  return byKey
}

/** The monthly series a push may be matched against: every one the card reminds about, less the stopped ones. */
export function candidatesOf(
  groups: readonly OccurrenceGroup[],
  transactions: readonly Transaction[],
  stopped: StoppedSeries,
): Candidate[] {
  const logged = loggedByKey(transactions)
  const candidates: Candidate[] = []
  for (const group of groups) {
    if (isStopped(group, stopped)) continue
    const series = monthlySeriesOf(group)
    if (!series) continue
    const seriesKey = groupKeyString(group.key)
    const extra = (logged.get(seriesKey) ?? []).filter((d) => !series.dates.includes(d))
    candidates.push({ series, seriesKey, logged: [...series.dates, ...extra].sort() })
  }
  return candidates
}

/**
 * The charge of this series the push could stand in for whatever its price, or null: the same direction, within
 * `SERIES_MATCH_DAYS` of the nearest usual day, and that usual day one the series is still waiting for, with no logged
 * charge answering for it.
 */
export function dueFor(
  push: PushToMatch,
  { series, seriesKey, logged }: Candidate,
): SeriesFit | null {
  const { group } = series
  if (rowDirection(group.key.type, group.amountCents) !== paymentDirection(push.suggestedType)) return null
  const offset = daysFromUsual(push.localDate, series.usual)
  if (Math.abs(offset) > SERIES_MATCH_DAYS) return null
  const usualDate = nearestUsualDate(push.localDate, series.usual)
  if (!awaitedDates(series).includes(usualDate)) return null
  if (chargeLoggedFor({ dates: logged, lead: series.lead }, usualDate)) return null
  return {
    seriesKey,
    description: group.label,
    accountId: group.key.accountId,
    categoryId: group.categoryId,
    type: group.key.type,
    amountCents: group.amountCents,
    usualDate,
    daysFromUsual: offset,
  }
}

/** The series this push fits, or null: one whose charge is due (`dueFor`) and whose newest charge it equals to the cent. */
export function fitOf(
  push: PushToMatch & { amountCents: number },
  candidate: Candidate,
): SeriesFit | null {
  return Math.abs(candidate.series.group.amountCents) === push.amountCents ? dueFor(push, candidate) : null
}
