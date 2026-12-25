/**
 * What `removeUser` asks of the daily sweep's way (`{ way: 'schedule' }`), on top of the rules every way shares. Nobody
 * asked for this removal, so it asks the sweep's rules again whatever the sweep found, and its batch is undone when
 * anything the sweep read has changed by the time it runs.
 */
import type { User } from '#src/domain/users.ts'
import { guardSql } from '../batchGuard'
import { getEntitlement } from '../entitlement/entitlement'
import { instantMs } from '../entitlement/instant'
import { MAY_STILL_CHARGE } from '../entitlement/subscriptionRepository'
import type { Env } from '../env'
import type { SignInId } from './freeMonthNotes'
import { RemovalRefused } from './removalRefused'
import { removalOn } from './removalSwitch'
import { isReviewAccountSql } from './reviewAccount'

/**
 * What the sweep read of the person at `readAt`, after its own last question to Apple. The batch is undone if any of it
 * is different when the batch runs: somebody who subscribed, claimed a purchase, started their month or linked or ended
 * a sign-in meanwhile stays. A sign-in linked after the read would otherwise be removed without being ended at Apple.
 */
export interface SweepRead {
  readAt: string
  notEntitledSince: string
  freeMonthBeganAt: string | null
  /** How many `apple_subscriptions` rows and `store_tokens` rows they had. */
  subscriptions: number
  tags: number
  /** Their sign-ins, as `signInsOf` reads them. */
  signIns: SignInId[]
}

/**
 * The sweep's own rules, asked here again whatever its query and its checks found, since nobody can undo a removal:
 * only with the switch on, never a free person or the review account, and only somebody whose 90 days are over at the
 * moment the sweep read them.
 */
export async function scheduledRules(
  env: Env,
  user: User,
  read: SweepRead,
): Promise<void> {
  if (!removalOn(env)) throw new RemovalRefused(user.id, 'switched-off')
  if (user.freeReason !== null) throw new RemovalRefused(user.id, 'free')
  const review = await env.DB.prepare(`SELECT ${isReviewAccountSql('?')} AS yes`)
    .bind(user.id)
    .first<{ yes: number }>()
  if (review?.yes !== 0) throw new RemovalRefused(user.id, 'review')
  const at = instantMs(read.readAt)
  if (Number.isNaN(at)) throw new RemovalRefused(user.id, 'not-due')
  const { entitled, removeAfter } = await getEntitlement(env.DB, user.id, new Date(at))
  if (entitled || removeAfter === null || removeAfter > read.readAt) throw new RemovalRefused(user.id, 'not-due')
}

/**
 * The sweep's guard: the person is as the sweep read them, still not free and not the review account, has had no
 * purchase bound, no answer of Apple's written and no tag made since `readAt`, nothing of theirs renews, and their
 * sign-ins are those read (the rule of `sameSignInsSql`, with numbered parameters).
 */
export function scheduledGuard(
  db: D1Database,
  userId: number,
  read: SweepRead,
): D1PreparedStatement {
  const conditions = [
    `EXISTS (SELECT 1 FROM users WHERE id = ?1 AND free_reason IS NULL AND not_entitled_since IS ?2
       AND free_month_began_at IS ?3)`,
    `NOT ${isReviewAccountSql('?1')}`,
    '(SELECT COUNT(*) FROM apple_subscriptions WHERE user_id = ?1) = ?4',
    'NOT EXISTS (SELECT 1 FROM apple_subscriptions WHERE user_id = ?1 AND (bound_at > ?5 OR checked_at > ?5))',
    `NOT EXISTS (SELECT 1 FROM apple_subscriptions WHERE user_id = ?1 AND ${MAY_STILL_CHARGE})`,
    '(SELECT COUNT(*) FROM store_tokens WHERE user_id = ?1) = ?6',
    '(SELECT COUNT(*) FROM user_identities WHERE user_id = ?1) = ?7',
    `NOT EXISTS (SELECT 1 FROM user_identities WHERE user_id = ?1
       AND provider || ':' || subject NOT IN (SELECT value FROM json_each(?8)))`,
  ]
  const signIns = JSON.stringify(read.signIns.map(({ provider, subject }) => `${provider}:${subject}`))
  return db
    .prepare(guardSql(conditions.join(' AND ')))
    .bind(
      userId,
      read.notEntitledSince,
      read.freeMonthBeganAt,
      read.subscriptions,
      read.readAt,
      read.tags,
      read.signIns.length,
      signIns,
    )
}
