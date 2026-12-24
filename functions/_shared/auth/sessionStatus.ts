/**
 * `GET /api/access/status` on a session host: everything the page needs about the signed-in person, in one answer.
 * The old address's answer is untouched and has none of these fields; the page reads a missing `via` as that address.
 */
import { emptyGroupGrants, type GroupGrants } from '#src/domain/accessGroups.ts'
import { hasStartedLedger, ownerOf, type User } from '#src/domain/users.ts'
import { getEntitlement, type Entitlement } from '../entitlement/entitlement'
import { planOf, type Plan } from '../store/plans'
import { removalOn } from './removalSwitch'
import type { FreeMonth } from '../entitlement/freeMonth'
import { storedTimeMs } from '../storedTime'
import { freeMonthFor } from './freeMonthNotes'
import { liveSessionCount, type SessionIdleDays } from './sessions'

/** How long a sign-in added to an account is flagged on every device. */
export const RECENT_SIGN_IN_MS = 7 * 24 * 60 * 60 * 1000

export interface SignInEntry {
  /** A random handle naming the sign-in to the page. The provider's own id for the person never leaves the server. */
  id: string
  provider: string
  email: string | null
  addedAt: string
  /** The sign-in the person was created with, or that claimed their carried-over ledger. At most one. */
  first: boolean
  /** Not the first, and added in the last 7 days. It draws the notice line and decides nothing. */
  recent: boolean
}

export interface SessionStatus {
  status: 'allowed'
  via: 'session'
  /** The key the person's data is stored under, which the page keys its saved copies by. */
  account: string
  email: string | null
  groups: GroupGrants
  /**
   * Missing when it could not be read: the page is read-only without it. `plan` is which plan its product is, where the
   * settings say (`store/plans.ts`), for the page's words; null when they do not. `removalOn` is whether the daily removal
   * is switched on (`removalSwitch.ts`): the page names `removeAfter` only while it is.
   */
  entitlement?: Entitlement & { plan: Plan | null; removalOn: boolean }
  /**
   * Keel's free month: once started, the person's own; before, what Start will give (`none`: a new month from the press).
   * Missing when it could not be read, the page then promising no month.
   */
  freeMonth?: FreeMonth
  /** True until the person has started a ledger. */
  isNew: boolean
  sessions: number
  /** How many days this session, the one that asked, may go unused: how long the page may keep its saved copy. */
  idleDays: SessionIdleDays
  signIns: SignInEntry[]
}

interface SignInRow {
  handle: string
  provider: string
  email: string | null
  added_at: string
  is_first: number
}

/**
 * A sign-in is recent for exactly 7 days after it was added, and never when it is the first. One whose date cannot be
 * read stays flagged: the line is how a person notices a sign-in they did not add.
 */
export function isRecentSignIn(
  row: { first: boolean; addedAt: string },
  now: Date,
): boolean {
  if (row.first) return false
  const added = storedTimeMs(row.addedAt)
  return Number.isNaN(added) || now.getTime() - added < RECENT_SIGN_IN_MS
}

async function signInsOf(
  db: D1Database,
  userId: number,
  now: Date,
): Promise<SignInEntry[]> {
  const { results } = await db
    .prepare('SELECT handle, provider, email, added_at, is_first FROM user_identities WHERE user_id = ?')
    .bind(userId)
    .all<SignInRow>()
  return results
    .map((row) => {
      const first = row.is_first === 1
      return {
        id: row.handle,
        provider: row.provider,
        email: row.email,
        addedAt: row.added_at,
        first,
        recent: isRecentSignIn({ first, addedAt: row.added_at }, now),
      }
    })
    .sort((a, b) => Number(b.first) - Number(a.first) || storedTimeMs(a.addedAt) - storedTimeMs(b.addedAt))
}

/** `read`'s answer, or undefined with an error in the log saying what could not be read. */
function orMissing<T>(
  what: string,
  read: Promise<T>,
): Promise<T | undefined> {
  return read.catch((e: unknown) => {
    console.error(`${what}: could not be read for the status answer`, e instanceof Error ? e.message : 'unknown')
    return undefined
  })
}

function withWords(
  entitlement: Entitlement,
  settings: Parameters<typeof planOf>[0] & Parameters<typeof removalOn>[0],
): Entitlement & { plan: Plan | null; removalOn: boolean } {
  return { ...entitlement, plan: planOf(settings, entitlement.productId), removalOn: removalOn(settings) }
}

export async function sessionStatus(
  env: {
    DB: D1Database
    FREE_MONTH_NOTE_KEY?: string | undefined
    APPLE_PRODUCT_IDS?: string | undefined
    APPLE_PRODUCT_PLANS?: string | undefined
    REMOVE_UNENTITLED?: string | undefined
  },
  user: User,
  idleDays: SessionIdleDays,
  now: Date = new Date(),
): Promise<SessionStatus> {
  const db = env.DB
  const [entitlement, freeMonth, sessions, signIns] = await Promise.all([
    orMissing('entitlement', getEntitlement(db, user.id, now)),
    orMissing('free month', freeMonthFor(env, user, now)),
    liveSessionCount(db, user.id, now),
    signInsOf(db, user.id, now),
  ])
  return {
    status: 'allowed',
    via: 'session',
    account: ownerOf(user),
    email: user.email,
    groups: { ...emptyGroupGrants(), expenses: true },
    ...(entitlement ? { entitlement: withWords(entitlement, env) } : {}),
    ...(freeMonth ? { freeMonth } : {}),
    isNew: !hasStartedLedger(user),
    sessions,
    idleDays,
    signIns,
  }
}
