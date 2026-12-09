import type { ListedPayment, NoticeContext } from '#src/domain/capture/notice.ts'
import { shiftDay } from '#src/domain/capture/reviewDates.ts'
import { DEFAULT_BUDGET_ROLLOVER_DAY } from '#src/domain/engine/dates.ts'
import type { RecurringSeries } from '#src/domain/engine/recurringSeries.ts'
import { ROLLOVER_DAY_SQL } from '../capture/captureCardBillsSql'
import {
  ACTIVE_ACCOUNTS_SQL,
  ACTIVE_CATEGORIES_SQL,
  MAX_SERIES_DESCRIPTIONS,
  SERIES_CANDIDATES_SQL,
  SERIES_OF_DESCRIPTIONS_SQL,
} from '../capture/captureNoticesSql'
import { descriptionNorm } from '../descriptionNorm'
import { foldSeries } from '../seriesFold'
import type { SeriesTuple } from '../seriesSql'
import { rows } from './d1CaptureSupport'

/**
 * What a notification's rules need of a person besides their open payments (`paymentNotice`): the categories and
 * accounts still in use and the rollover day, in three reads run together.
 */
export async function readNoticeContext(
  db: D1Database,
  owner: string,
): Promise<NoticeContext> {
  const [categories, accounts, settings] = await Promise.all([
    rows<{ id: number; name: string }>(db, ACTIVE_CATEGORIES_SQL, owner),
    rows<{ id: number }>(db, ACTIVE_ACCOUNTS_SQL, owner),
    db.prepare(ROLLOVER_DAY_SQL).bind(owner).first<{ budget_rollover_day: number | null }>(),
  ])
  return {
    categories: new Map(categories.map((c) => [c.id, c.name])),
    accounts: new Set(accounts.map((a) => a.id)),
    rolloverDay: settings?.budget_rollover_day ?? DEFAULT_BUDGET_ROLLOVER_DAY,
  }
}

/**
 * How far before a payment a series' newest charge may be and still be looked for, in days. A series waits for the
 * first two usual days after its newest charge that nothing answers for (`awaitedDates`), and a payment may be a few
 * days past its usual day: about 70 days for a regular series (`seriesReach.test.ts` holds the match to that). The
 * window is near twice that, since a series missed here would let "ready" be said of a payment the card reviews.
 */
export const SERIES_LOOKBACK_DAYS = 130

/** How far after a payment a series' newest charge may be dated. A fitting payment comes after that charge. */
export const SERIES_LOOKAHEAD_DAYS = 10

/** The price a payment would be saved at, when it has one. */
const priceOf = (p: ListedPayment): number | null => (p.suggestion ? p.suggestion.amountCents : p.amountCents)

/**
 * The person's recurring series that any of these payments could fit, and the ones their own names for the merchants
 * name, as `GET /series` would give them, in two reads. The first finds the descriptions of rows at the payments'
 * prices near their days; the second reads every row of those descriptions, so each series is whole. It throws when
 * the first finds more descriptions than it may read, and the notification then carries no verdict. Rows that still
 * wait for a `description_norm` (the first requests after it was added) are not seen, as they are not by a list read.
 */
export async function readSeriesFor(
  db: D1Database,
  owner: string,
  payments: readonly ListedPayment[],
): Promise<RecurringSeries[]> {
  const prices = [...new Set(payments.map(priceOf).filter((cents): cents is number => cents !== null && cents > 0))]
  if (prices.length === 0) return []
  const days = payments.map((p) => p.localDate).sort()
  const candidates = await rows<{ description_norm: string }>(
    db,
    SERIES_CANDIDATES_SQL,
    owner,
    shiftDay(days[0]!, -SERIES_LOOKBACK_DAYS),
    shiftDay(days[days.length - 1]!, SERIES_LOOKAHEAD_DAYS),
    JSON.stringify(prices),
  )
  // Past the limit some description, and so perhaps a series, would be left out, and "ready" said of its payment.
  if (candidates.length > MAX_SERIES_DESCRIPTIONS) throw new Error('too many descriptions to read the series of')
  // A payment's own name may be a series of another price, which the match also asks about.
  const named = payments.flatMap((p) => (p.suggestion?.description ? [descriptionNorm(p.suggestion.description)] : []))
  const descriptions = [...new Set([...candidates.map((c) => c.description_norm), ...named])]
  if (descriptions.length === 0) return []
  const found = await db
    .prepare(SERIES_OF_DESCRIPTIONS_SQL)
    .bind(owner, JSON.stringify(descriptions))
    .raw<SeriesTuple>()
  return foldSeries(found)
}
