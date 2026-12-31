import { useLayoutEffect, useMemo, useState } from 'react'
import { dismissRecommendation } from '#src/data/recommendationDecisionsApi.ts'
import { forgetAdd } from '#src/data/recommendationsApi.ts'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { SeriesFit } from '#src/domain/capture/seriesMatch.ts'
import type { WaitingTotals } from '#src/domain/capture/totals.ts'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { rememberCardOf } from './cardLinks'
import { cardBillSeed } from './cardBillSeed'
import { notCardBillAnswered } from './reviewCardBill'
import { billMarker, oneTapBills, useNotCardBills } from './useCardBills'
import type { ReviewCore } from './reviewContext'
import { adder, dismissed, muter, name, pairedDecide } from './reviewDecides'
import type { ReviewView } from './reviewFields'
import { introOf } from './reviewIntro'
import { queuedSeed } from './reviewQueue'
import { withCarried } from './sameCarried'
import { askedAbout, stillAsked, type Asked, type Pairs } from './samePair'
import { useReviewViews } from './useReviewViews'
import { sameAnswerer, sameSteps, useSameAnswers } from './useSameAnswers'

/** What the card, the sheet and the rows work with: the payments as the seven fields, and what a person can do with each. */
export interface ReviewApi {
  /** Newest day first, with the payment a yes to "Same payment?" removes right under the one it keeps. */
  views: ReviewView[]
  /** Each waiting payment that may be one with another, or one card's bill told twice, by id. */
  pairs: Pairs
  /** Which payment each one that does not sit in its own place sits under, by id. */
  under: ReadonlyMap<string, string>
  /** "Same payment?" about this payment, or null. */
  asked: (view: ReviewView) => Asked | null
  /** Money in and out across the payments. Null while more wait than are loaded, when a sum would be short. */
  totals: WaitingTotals | null
  /** How many count: see `ReviewCore.count`. */
  count: number
  /** This device's day: see `ReviewCore.today`. */
  today: string
  /** How many are listed, counted or not. */
  listed: number
  hasMore: boolean
  more: () => void
  error: string | null
  retry: () => void
  failures: ReadonlyMap<string, string>
  canWrite: boolean
  /** One tap. Only does anything for a payment `oneTap` allows. */
  add: (view: ReviewView) => void
  dontAdd: (view: ReviewView) => void
  /** Answers "Same payment?": yes removes the payment the question says, no keeps both. */
  answer: (
    asked: Asked,
    same: boolean,
  ) => void
  /** Opens the add form on this payment, placed among the others so the form can move between them. */
  review: (view: ReviewView) => void
  /** Opens the add form on this payment filled from one of the series its hint offers, which the person picked. */
  reviewAs: (
    view: ReviewView,
    series: SeriesFit,
  ) => void
  /**
   * One tap on Mark paid: marks the statement of the card this sender's bills are for paid, and takes the payment and
   * the other half of its pair off the list, held for the undo window. Only does anything when `mayMark`.
   */
  markPaid: (view: ReviewView) => void
  /**
   * Whether one tap may mark this payment: its outcome is `ready` and nothing but its pair would go with it. Another
   * payment of the same amount is only taken from the review view, where it is listed with a tick.
   */
  mayMark: (view: ReviewView) => boolean
  /** What a Mark paid button says to a screen reader: "Mark Iberia Icon December paid, 2.205,13 €". */
  markLabel: (view: ReviewView) => string
}

/** The payment with the account its card was just linked to, when it was. */
function withLink(
  rec: RecommendationInfo,
  linked: ReadonlyMap<string, number>,
): RecommendationInfo {
  const account = rec.card ? linked.get(`${rec.card.source}:${rec.card.digits}`) : undefined
  return account === undefined ? rec : { ...rec, accountId: account }
}

/** Cards just linked, by `source:digits`, until the next read brings the server's own accounts. */
function useLinkedCards(loads: number) {
  const [linked, setLinked] = useState<ReadonlyMap<string, number>>(new Map())
  const [seenLoads, setSeenLoads] = useState(loads)
  if (seenLoads !== loads) {
    setSeenLoads(loads)
    setLinked(new Map())
  }
  return [linked, setLinked] as const
}

/** Works the payments out as the seven fields a person sees, and turns a press into a held decision. */
export function useReviewApi(core: ReviewCore): ReviewApi {
  const { model, submit, openForm } = core
  const format = useMoneyFormat()
  const [linked, setLinked] = useLinkedCards(core.loads)
  const answers = useSameAnswers()
  const notBills = useNotCardBills(core.loads)
  const items = useMemo(() => {
    const shown = core.items.map((r) =>
      notCardBillAnswered(withCarried(withLink(r, linked), answers.carried.get(r.id)), notBills.notBills),
    )
    return stillAsked(shown, answers.different)
  }, [core.items, linked, answers.carried, answers.different, notBills.notBills])
  const { views, pairs, under, totals, list, describe } = useReviewViews(items, model, answers.different, core.today)
  const decide = pairedDecide(core.decide, pairs)
  const bills = { ...notBills, mark: billMarker(decide, core.statementMarked) }
  const answer = sameAnswerer({ decide, answers, listed: core.items, describe })
  useLayoutEffect(() => list.answerWith(answer))

  const dontAdd = (view: ReviewView) => {
    decide(view.rec.id, dismissed(view), `remove ${name(view)}`, async () => {
      await dismissRecommendation(view.rec.id)
      forgetAdd(view.rec.id)
    })
  }
  const rememberFor = (v: ReviewView) =>
    rememberCardOf(v, (key, accountId) => setLinked((held) => new Map(held).set(key, accountId)))
  const reviewAs = (
    view: ReviewView,
    series: SeriesFit,
  ) => review(describe(view.rec, { kind: 'series', series }))
  function review(view: ReviewView) {
    const intro = (v: ReviewView) => introOf(v, format, core.today)
    const cardBill = (v: ReviewView) =>
      cardBillSeed(v, { ...bills, views: list.open(), pair: pairs.get(v.rec.id), format })
    const same = sameSteps(list, core, answers, format)
    openForm(
      queuedSeed(view, list, { dontAdd, mute: muter(decide), rememberFor, choose: reviewAs, intro, cardBill, same }),
    )
  }
  return {
    views,
    pairs,
    totals: core.hasMore ? null : totals,
    count: core.count,
    today: core.today,
    listed: core.listed,
    hasMore: core.hasMore,
    more: core.more,
    error: core.error,
    retry: core.retry,
    failures: core.failures,
    canWrite: core.canWrite,
    add: adder(decide, submit, format),
    dontAdd,
    under,
    asked: (view) => askedAbout(view, pairs),
    answer,
    review,
    reviewAs,
    ...oneTapBills(bills, views, pairs, format),
  }
}
