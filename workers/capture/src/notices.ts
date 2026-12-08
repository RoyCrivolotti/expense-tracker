import { paymentNotice } from '#src/domain/capture/notice.ts'
import type { NoticeContext, PaymentNotice } from '#src/domain/capture/notice.ts'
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

/**
 * What a notification says of a person's open payments, from the list the app reads (`listOpenRecommendations`), so
 * the suggestion, the card bill and "Same payment?" are the ones the review card will show.
 */
export function noticeReader(
  captures: Pick<CaptureRepository, 'listOpenRecommendations'>,
  context: (owner: string) => Promise<NoticeContext>,
): ReadNotices {
  return async (owner) => {
    const [page, ctx] = await Promise.all([captures.listOpenRecommendations(owner, NOTICE_PAGE + 1), context(owner)])
    return {
      notices: page.slice(0, NOTICE_PAGE).map((rec) => paymentNotice(rec, ctx)),
      complete: page.length <= NOTICE_PAGE,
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
      : { ready: false, reason: verdict.reason }),
  }
}
