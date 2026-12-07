import type { NoticeContext } from '#src/domain/capture/notice.ts'
import { DEFAULT_BUDGET_ROLLOVER_DAY } from '#src/domain/engine/dates.ts'
import { ROLLOVER_DAY_SQL } from '../capture/captureCardBillsSql'
import { rows } from './d1CaptureSupport'

const ACTIVE_CATEGORIES_SQL = `SELECT id, name FROM categories WHERE owner = ?1 AND active = 1`
const ACTIVE_ACCOUNTS_SQL = `SELECT id FROM accounts WHERE owner = ?1 AND active = 1`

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
