import { useLayoutEffect, useMemo, useState } from 'react'
import {
  dismissDuplicateRecommendation,
  dismissRecommendation,
  muteWording,
} from '#src/data/recommendationDecisionsApi.ts'
import { reloadRecommendations, type RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import type { SeriesFit, SeriesHint } from '#src/domain/capture/seriesMatch.ts'
import type { WaitingTotals } from '#src/domain/capture/totals.ts'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { useStoppedSuggestions } from '../tabs/stoppedSuggestions'
import type { ExpenseModel } from '../useExpenseData'
import { useHistoryWatch } from '../useHistoryWatch'
import { rememberCardOf } from './cardLinks'
import { cardBillSeed } from './cardBillSeed'
import { judgedOnPaidDay, notCardBillAnswered } from './reviewCardBill'
import { oneTapBills, useCardBills } from './useCardBills'
import type { ReviewCore } from './reviewContext'
import { describeRecommendation, transactionOf, type ReviewView } from './reviewFields'
import { seriesHintsOf } from './reviewSeries'
import { toastText } from './reviewFormat'
import { introOf } from './reviewIntro'
import { billPairs, carriedTo, pairSides, tiedOrder, totalsOf, withCarried, type Carried } from './reviewPairs'
import { queuedSeed, WaitingList } from './reviewQueue'
import { rowTitle } from './reviewRowText'
import { localToday } from './reviewToday'
import type { PairSide } from './reviewWhy'

/** What the card, the sheet and the rows work with: the payments as the seven fields, and what a person can do with each. */
export interface ReviewApi {
  /** Newest day first, with the announcement of a same-bill pair right under its charge. */
  views: ReviewView[]
  /** The two halves of each bill that may be waiting twice, by payment id. */
  pairs: ReadonlyMap<string, PairSide>
  /** Money in and out across the payments. Null while more wait than are loaded, when a sum would be short. */
  totals: WaitingTotals | null
  count: number
  hasMore: boolean
  more: () => void
  error: string | null
  retry: () => void
  failures: ReadonlyMap<string, string>
  canWrite: boolean
  /** One tap. Only does anything for a payment `oneTap` allows. */
  add: (view: ReviewView) => void
  dontAdd: (view: ReviewView) => void
  /**
   * Removes the announcement of the pair this payment is in, and nothing else. The charge stays to be reviewed, under
   * the announcement's merchant when it has none of its own, from the press until Undo.
   */
  dismissDuplicate: (view: ReviewView) => void
  /** Opens the add form on this payment, placed among the others so the form can move between them. */
  review: (view: ReviewView) => void
  /** Opens the add form on this payment filled from one of the series its hint offers, which the person picked. */
  reviewAs: (
    view: ReviewView,
    series: SeriesFit,
  ) => void
  /**
   * One tap on Mark paid: marks the statement of the card this sender's bills are for paid, and takes the payment and
   * the other half of its same-bill pair off the list, held for the undo window. Only does anything when `mayMark`.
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

const name = (view: ReviewView) => rowTitle(view).long
const dismissed = (view: ReviewView) => `Dismissed \u00b7 ${name(view)}`

// Names no merchant: the payment that stays may just have taken the removed one's.
const DUPLICATE_REMOVED =
  'Duplicate removed\nOnly this suggestion is removed. Nothing is created and the app learns nothing.'

/** Mutes the wording behind a payment and takes the payment off the list, held for the undo window like "Don't add". */
const muter =
  (decide: ReviewCore['decide']) =>
  (
    view: ReviewView,
    templateId: string,
    confirmed: boolean,
  ) => {
    const said = `${dismissed(view)}\nNew notifications worded like this will not show up.`
    decide(view.rec.id, said, `remove ${name(view)}`, async () => {
      try {
        await muteWording(templateId, view.rec.id, confirmed)
      } catch (e) {
        // Refused when the list's count was out of date, so the next press asks with the right one.
        reloadRecommendations()
        throw e
      }
    })
  }

/**
 * The payments as the seven fields, each with what the monthly series say it may be. The series are the recurring
 * card's, so the card reads the whole history the way it does, and leaves out the series the person stopped there.
 */
function useViews(
  items: readonly RecommendationInfo[],
  model: ExpenseModel,
) {
  const merchants = useMemo(() => buildMerchantIndex(model.dataset.transactions), [model.dataset.transactions])
  useHistoryWatch(model)
  const { stopped } = useStoppedSuggestions()
  const hints = useMemo(() => seriesHintsOf(items, model, merchants, stopped), [items, model, merchants, stopped])
  const { views, pairs, totals } = useMemo(() => {
    const described = items.map((r) => describeRecommendation(r, model, merchants, hints.get(r.id)))
    const listed = judgedOnPaidDay(described, pairSides(described, billPairs(described)))
    const bills = billPairs(listed)
    return { views: tiedOrder(listed, bills), pairs: pairSides(listed, bills), totals: totalsOf(listed, bills) }
  }, [items, model, merchants, hints])
  // An open form reads the latest views when it moves on, not the ones it started with. Set before paint, so its
  // counter never shows a payment just put aside.
  const [list] = useState(() => new WaitingList())
  useLayoutEffect(() => list.set(views), [list, views])
  const describe = (
    rec: RecommendationInfo,
    hint: SeriesHint,
  ) => describeRecommendation(rec, model, merchants, hint)
  return { views, pairs, totals, list, describe }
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
  const { model, decide, submit, openForm } = core
  const format = useMoneyFormat()
  const [linked, setLinked] = useLinkedCards(core.loads)
  // Charges named by a pending or sent Dismiss duplicate, by id, until the server's own text replaces what they had.
  const [carried, setCarried] = useState<ReadonlyMap<string, Carried>>(new Map())
  const bills = useCardBills(decide, core.loads, core.statementMarked)
  const items = useMemo(
    () => core.items.map((r) => notCardBillAnswered(withCarried(withLink(r, linked), carried), bills.notBills)),
    [core.items, linked, carried, bills.notBills],
  )
  const { views, pairs, totals, list, describe } = useViews(items, model)

  const dontAdd = (view: ReviewView) => {
    decide(view.rec.id, dismissed(view), `remove ${name(view)}`, () => dismissRecommendation(view.rec.id))
  }
  const rememberFor = (v: ReviewView) =>
    rememberCardOf(v, (key, accountId) => setLinked((held) => new Map(held).set(key, accountId)))
  const reviewAs = (
    view: ReviewView,
    series: SeriesFit,
  ) => review(describe(view.rec, { kind: 'series', series }))
  function review(view: ReviewView) {
    const intro = (v: ReviewView) => introOf(v, pairs.get(v.rec.id), format, localToday())
    const cardBill = (v: ReviewView) =>
      cardBillSeed(v, { ...bills, views: list.open(), pair: pairs.get(v.rec.id), format })
    openForm(queuedSeed(view, list, { dontAdd, mute: muter(decide), rememberFor, choose: reviewAs, intro, cardBill }))
  }
  return {
    views,
    pairs,
    totals: core.hasMore ? null : totals,
    count: core.count,
    hasMore: core.hasMore,
    more: core.more,
    error: core.error,
    retry: core.retry,
    failures: core.failures,
    canWrite: core.canWrite,
    add: (view) => {
      const input = transactionOf(view)
      if (input && submit)
        decide(view.rec.id, toastText('Added', view, format), `add ${name(view)}`, () => submit(view.rec.id, input))
    },
    dontAdd,
    dismissDuplicate: (view) => {
      const side = pairs.get(view.rec.id)
      if (!side) return
      const [notice, charge] = side.role === 'announcement' ? [view, side.other] : [side.other, view]
      const id = charge.rec.id
      const carry = carriedTo(charge, notice)
      if (carry) setCarried((held) => new Map(held).set(id, carry))
      const putBack = () => setCarried((held) => new Map([...held].filter(([k]) => k !== id)))
      decide(
        notice.rec.id,
        DUPLICATE_REMOVED,
        `remove ${name(notice)}`,
        () => dismissDuplicateRecommendation(notice.rec.id, id),
        carry ? putBack : undefined,
      )
    },
    review,
    reviewAs,
    ...oneTapBills(bills, views, pairs, format),
  }
}
