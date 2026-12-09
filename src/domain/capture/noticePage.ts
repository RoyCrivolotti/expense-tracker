/**
 * What a notification says of a whole page of waiting payments: each one's verdict with the monthly series it may be,
 * and how the page splits for a summary (`notice.ts` has the rule for one payment).
 */
import { occurrenceGroupFromSeries, type RecurringSeries } from '../engine/recurringSeries'
import { historyOf, inUse, paymentNotice, shown } from './notice'
import type { ListedPayment, NoticeContext, PaymentNotice } from './notice'
import { matchPushesToSeries, type PushToMatch } from './seriesMatch'
import { votedName } from './seriesTap'
import { waitingTotals } from './totals'

/** The amount, direction and names the monthly series are matched on, as the review card hands them over. */
function pushOf(
  p: ListedPayment,
  ctx: NoticeContext,
): PushToMatch {
  const { amountCents, type, accountId } = shown(p)
  const history = historyOf(p.suggestion)
  return {
    id: p.id,
    createdAt: p.createdAt,
    localDate: p.localDate,
    amountCents,
    currency: p.currency,
    suggestedType: type,
    accountId: inUse(accountId, ctx.accounts),
    votedDescription: votedName({ name: history.description, otherSpelling: history.otherSpelling }),
  }
}

/**
 * What a notification says of each waiting payment, with the monthly series each may be. `series` are the person's
 * recurring series as `GET /series` gives them, or the ones any of these payments could fit; the match is the one the
 * review card runs, in its cautious form: the server does not know which series the person stopped on a device, nor
 * which of these payments that device holds, so neither may take a hint away here.
 */
export function paymentNotices(
  payments: readonly ListedPayment[],
  ctx: NoticeContext,
  series: readonly RecurringSeries[],
): PaymentNotice[] {
  const hints = matchPushesToSeries(
    payments.map((p) => pushOf(p, ctx)),
    [],
    { groups: series.map(occurrenceGroupFromSeries), cautious: true },
  )
  return payments.map((p) => paymentNotice(p, ctx, hints.get(p.id)))
}

/** What a summary says of everything waiting. */
export interface NoticeSplit {
  ready: number
  look: number
  /** Money out and money in, by the rule the review card's totals use (`waitingTotals`). */
  outCents: number
  inCents: number
  /** The payment that needs a look, when exactly one does. */
  onlyLook: PaymentNotice | null
}

/** How the waiting payments split into ready and needing a look, and what they add up to each way. */
export function noticeSplit(notices: readonly PaymentNotice[]): NoticeSplit {
  const looks = notices.filter((n) => !n.verdict.ready)
  const twice = new Set(notices.filter((n) => n.twice).map((n) => n.id))
  const totals = waitingTotals(
    notices.map((n) => ({ id: n.id, amountCents: n.amountCents, currency: n.currency, suggestedType: n.type })),
    twice,
  )
  return {
    ready: notices.length - looks.length,
    look: looks.length,
    ...totals,
    onlyLook: looks.length === 1 ? (looks[0] ?? null) : null,
  }
}
