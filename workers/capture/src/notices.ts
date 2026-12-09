import { paymentNotices } from '#src/domain/capture/noticePage.ts'
import type { ListedPayment, NoticeContext, PaymentNotice } from '#src/domain/capture/notice.ts'
import type { RecurringSeries } from '#src/domain/engine/recurringSeries.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'

/** The most open payments a notification is worked out from: one page of the list the app itself reads. */
export const NOTICE_PAGE = 100

/** Reads what a notification says of each of a person's open payments. */
export type ReadNotices = (owner: string) => Promise<OpenNotices>

export interface OpenNotices {
  notices: PaymentNotice[]
  /** False when more payments are open than were read, so nothing can be said of them all. */
  complete: boolean
}

/** What the reader needs of the person besides the list. A failure of either fails the read, and the caller falls back. */
export interface NoticeReads {
  context: (owner: string) => Promise<NoticeContext>
  /** The monthly series these payments could fit (`readSeriesFor`). */
  series: (
    owner: string,
    payments: readonly ListedPayment[],
  ) => Promise<RecurringSeries[]>
}

/**
 * What a notification says of a person's open payments, from the list the app reads (`listOpenRecommendations`), so
 * the suggestion, the card bill and "Same payment?" are the ones the review card will show, with the monthly series
 * each may be. Without the series nothing is said at all: "ready" must never be claimed for a payment the card reviews.
 */
export function noticeReader(
  captures: Pick<CaptureRepository, 'listOpenRecommendations'>,
  reads: NoticeReads,
): ReadNotices {
  return async (owner) => {
    const [listed, ctx] = await Promise.all([
      captures.listOpenRecommendations(owner, NOTICE_PAGE + 1),
      reads.context(owner),
    ])
    const page = listed.slice(0, NOTICE_PAGE)
    return {
      notices: paymentNotices(page, ctx, await reads.series(owner, page)),
      complete: listed.length <= NOTICE_PAGE,
    }
  }
}

/** A payment as the service worker in `src/sw/push.ts` reads it: what would be saved, and ready or why not. */
export function paymentFacts(notice: PaymentNotice): Record<string, unknown> {
  const { verdict } = notice
  return {
    ...(notice.amountCents !== null && notice.currency
      ? { amountCents: notice.amountCents, currency: notice.currency }
      : {}),
    merchant: notice.name,
    ...(verdict.ready
      ? { ready: true, type: verdict.type, category: verdict.category }
      : verdict.reason === 'announced'
        ? // The type only says whether the money leaves or arrives on that day.
          { ready: false, reason: verdict.reason, due: verdict.due, ...(notice.type ? { type: notice.type } : {}) }
        : { ready: false, reason: verdict.reason }),
  }
}
