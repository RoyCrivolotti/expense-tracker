/**
 * What the daily sweep reads. Every statement here leaves out the same people, by `SWEPT`, in the query itself: a ledger
 * carried over from the old address (the operator's among them), anyone with free access and the account Apple's
 * reviewer signs in to. `removeUser` refuses all three again by itself.
 */
import { userColumnsOf, userFromJoinedRow } from '../adapters/d1UserRepository'
import { isReviewAccountSql } from '../auth/reviewAccount'
import type { StoredSubscription } from '../entitlement/decide'
import type { User } from '#src/domain/users.ts'

/** The people the sweep looks at, as a condition on `users u`. */
export const SWEPT = `u.legacy_owner IS NULL AND u.free_reason IS NULL AND NOT ${isReviewAccountSql('u.id')}`

const DAY_MS = 86_400_000
const PAGE = 200

/** One page of the people the sweep looks at, by number from `after` on. */
export async function peoplePage(
  db: D1Database,
  after: number,
  swept: string = SWEPT,
): Promise<User[]> {
  const { results } = await db
    .prepare(`SELECT ${userColumnsOf('u')} FROM users u WHERE u.id > ? AND ${swept} ORDER BY u.id LIMIT ${PAGE}`)
    .bind(after)
    .all<object>()
  return results.flatMap((row) => userFromJoinedRow(row) ?? [])
}

export const PEOPLE_PAGE = PAGE

/** The person numbered `id`, whoever they are, or null when there is none. */
export async function personById(
  db: D1Database,
  id: number,
): Promise<User | null> {
  const row = await db
    .prepare(`SELECT ${userColumnsOf('u')} FROM users u WHERE u.id = ?`)
    .bind(id)
    .first<object>()
  return row && userFromJoinedRow(row)
}

/**
 * Everyone whose clock started 90 days before `now` or earlier: the only people whose removal date can have passed,
 * since a free month that ended later only moves the date on. A clock that cannot be read is nobody's here; the clock
 * step mends it. The 90 days themselves are decided by `decideEntitlement`, never by this query.
 */
export async function clockedOver90Days(
  db: D1Database,
  now: Date,
  swept: string = SWEPT,
): Promise<User[]> {
  const { results } = await db
    .prepare(
      `SELECT ${userColumnsOf('u')} FROM users u
       WHERE ${swept} AND u.not_entitled_since IS NOT NULL AND julianday(u.not_entitled_since) <= julianday(?)
       ORDER BY u.id`,
    )
    .bind(new Date(now.getTime() - 90 * DAY_MS).toISOString())
    .all<object>()
  return results.flatMap((row) => userFromJoinedRow(row) ?? [])
}

interface SubscriptionRow {
  user_id: number
  original_transaction_id: string
  environment: string
  product_id: string
  status: number
  expires_at: string | null
  grace_expires_at: string | null
  auto_renew: number
  in_intro_offer: number
  revoked_at: string | null
}

export interface HeldRow extends StoredSubscription {
  environment: string
}

/** The subscription rows of `people`, by person, each person's in the order `listSubscriptions` reads them. */
export async function subscriptionsOf(
  db: D1Database,
  people: readonly number[],
): Promise<Map<number, HeldRow[]>> {
  const { results } = await db
    .prepare(
      `SELECT user_id, original_transaction_id, environment, product_id, status, expires_at, grace_expires_at,
         auto_renew, in_intro_offer, revoked_at
       FROM apple_subscriptions WHERE user_id IN (SELECT value FROM json_each(?)) ORDER BY original_transaction_id`,
    )
    .bind(JSON.stringify(people))
    .all<SubscriptionRow>()
  const byPerson = new Map<number, HeldRow[]>(people.map((id) => [id, []]))
  for (const r of results) {
    byPerson.get(r.user_id)?.push({
      originalTransactionId: r.original_transaction_id,
      environment: r.environment,
      productId: r.product_id,
      status: r.status,
      expiresAt: r.expires_at,
      graceExpiresAt: r.grace_expires_at,
      autoRenew: r.auto_renew,
      inIntroOffer: r.in_intro_offer,
      revokedAt: r.revoked_at,
    })
  }
  return byPerson
}

/**
 * The Production subscriptions to ask Apple about tonight, oldest check first: those that end within two days or have
 * ended while Apple's last word was not final (2 expired, 5 revoked), and any not asked about in seven days. A Sandbox
 * row is never among them: it is taken as stored and ends at its stored expiry.
 */
export async function dueForRecheck(
  db: D1Database,
  now: Date,
  limit: number,
  swept: string = SWEPT,
): Promise<{ originalTransactionId: string; holder: number }[]> {
  const soon = new Date(now.getTime() + 2 * DAY_MS).toISOString()
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString()
  const { results } = await db
    .prepare(
      `SELECT s.original_transaction_id AS id, s.user_id AS holder FROM apple_subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE s.environment = 'Production' AND ${swept}
         AND ((s.status NOT IN (2, 5) AND (s.expires_at IS NULL OR s.expires_at <= ?)) OR NOT s.checked_at > ?)
       ORDER BY s.checked_at, s.original_transaction_id LIMIT ?`,
    )
    .bind(soon, weekAgo, limit)
    .all<{ id: string; holder: number }>()
  return results.map(({ id, holder }) => ({ originalTransactionId: id, holder }))
}

/**
 * How many of a person's Production subscriptions hold no answer of Apple's stored since `since`. A failed or unused
 * answer leaves `checked_at` as it was; a refresh that Apple could not answer moves it too, which is why this is never
 * the only check.
 */
export async function notAnsweredSince(
  db: D1Database,
  userId: number,
  since: Date,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM apple_subscriptions
       WHERE user_id = ? AND environment = 'Production' AND NOT julianday(checked_at) >= julianday(?)`,
    )
    .bind(userId, since.toISOString())
    .first<{ n: number }>()
  return row?.n ?? 0
}

/** How many tags and payments a person has: for the report, and for what the removal's guard holds still. */
export async function countsOf(
  db: D1Database,
  user: User,
  owner: string,
): Promise<{ tags: number; payments: number }> {
  const [tags, payments] = await db.batch<{ n: number }>([
    db.prepare('SELECT COUNT(*) AS n FROM store_tokens WHERE user_id = ?').bind(user.id),
    db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?').bind(owner),
  ])
  return { tags: tags?.results[0]?.n ?? 0, payments: payments?.results[0]?.n ?? 0 }
}
