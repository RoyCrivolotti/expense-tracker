import type { UserRepository } from '#src/domain/ports/userRepository.ts'
import { ownerOf, userKeyOf, type User } from '#src/domain/users.ts'

interface UserRow {
  id: number
  legacy_owner: string | null
  email: string | null
  free_reason: string | null
  not_entitled_since: string | null
  welcomed_at: string | null
  free_month_began_at: string | null
  created_at: string
}

const COLUMN_NAMES = [
  'id',
  'legacy_owner',
  'email',
  'free_reason',
  'not_entitled_since',
  'welcomed_at',
  'free_month_began_at',
  'created_at',
]
const COLUMNS = COLUMN_NAMES.join(', ')

/**
 * The row's columns qualified by `alias`, for a statement that reads a person together with another table (a session)
 * in one read. `userFromJoinedRow` maps the result. No other table read alongside may have a column of these names.
 */
export function userColumnsOf(alias: string): string {
  return COLUMN_NAMES.map((name) => `${alias}.${name}`).join(', ')
}

/** The person in a row read with `userColumnsOf`, or null when the join found none. */
export function userFromJoinedRow(row: object): User | null {
  const user = row as Partial<UserRow>
  return typeof user.id === 'number' && typeof user.created_at === 'string' ? toUser(user as UserRow) : null
}

/**
 * The owners (`ownerOf`) of everyone who has a sign-in of the app's own, as a subquery. The owner of a ledger that is
 * reached through Cloudflare Access alone is not among them.
 */
export const OWNERS_WITH_A_SIGN_IN = `(SELECT COALESCE(u.legacy_owner, 'u' || u.id) FROM users u
  WHERE EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id))`

function toUser(row: UserRow): User {
  return {
    id: row.id,
    legacyOwner: row.legacy_owner,
    email: row.email,
    freeReason: row.free_reason,
    notEntitledSince: row.not_entitled_since,
    welcomedAt: row.welcomed_at,
    freeMonthBeganAt: row.free_month_began_at,
    createdAt: row.created_at,
  }
}

export function createD1UserRepository(env: { DB: D1Database }): UserRepository {
  const db = env.DB
  const one = async (
    where: string,
    value: string | number,
  ): Promise<User | null> => {
    const row = await db.prepare(`SELECT ${COLUMNS} FROM users WHERE ${where} = ?`).bind(value).first<UserRow>()
    return row ? toUser(row) : null
  }
  return {
    findUser: (id) => one('id', id),
    findByOwner: async (owner) => {
      const key = userKeyOf(owner)
      const user = 'id' in key ? await one('id', key.id) : await one('legacy_owner', key.legacyOwner)
      // A carried-over row's data is keyed by its address, never by its number.
      return user && ownerOf(user) === owner ? user : null
    },
    startLedger: async (
      id,
      at,
      termsVersion,
      month,
    ) => {
      // The condition is in the statement, so of two that arrive at once one writes and the first dates stay. The clock
      // is set only for somebody without the free mark, whose clock stays empty.
      const row = await db
        .prepare(
          `UPDATE users SET welcomed_at = ?, terms_version = ?, free_month_began_at = ?,
             not_entitled_since = CASE WHEN free_reason IS NULL THEN ? ELSE NULL END
           WHERE id = ? AND welcomed_at IS NULL RETURNING id`,
        )
        .bind(at.toISOString(), termsVersion, month.beganAt, month.notEntitledSince, id)
        .first()
      if (row) return 'started'
      return (await one('id', id)) ? 'already' : 'gone'
    },
  }
}
