/**
 * Who a sign-in the provider vouched for belongs to. In order:
 *
 * 1. A sign-in already on file, by the provider's own id for the person: that person. Its address and last use are
 *    brought up to date, and nothing else is read: once a sign-in is known, its address never decides anything.
 * 2. A Google address that is the key of a carried-over ledger: refused (`needs-help`) and nothing is created, because
 *    a second, empty ledger under that address would only confuse. Claiming that ledger by its Google account is a
 *    rule of its own, not made here.
 * 3. Anyone else is a new person: their `users` row and this sign-in, marked as their first, in one batch, so neither
 *    exists without the other. That includes an Apple sign-in whose address is a carried-over ledger's: Apple never
 *    opens a ledger by its address, so it starts a ledger of its own, and the page tells the person it is new.
 *
 * No two people are ever joined because their addresses match.
 */
import { isCarriedOver } from '#src/domain/users.ts'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { base64urlEncode } from '../es256'
import type { SignInProvider } from './providers/providerSettings'

/** What the provider's token endpoint vouched for, after every check on the ID token passed. */
export interface VouchedSignIn {
  provider: SignInProvider
  /** The provider's own id for the person (`sub`). Never leaves the server. */
  subject: string
  /** The address the token carried, or null when it carried none (Apple after the first sign-in). */
  email: string | null
  /** Apple's private relay address. */
  emailIsRelay: boolean
  /** The developer team an Apple subject belongs to, since Apple's ids are per team. Null for Google. */
  appleTeamId: string | null
  /** Apple's refresh token from this exchange, kept to revoke the sign-in when the account is deleted. */
  refreshToken: string | null
}

export type FoundUser =
  | { kind: 'found'; userId: number }
  | { kind: 'created'; userId: number }
  /** The Google address is a carried-over ledger's: the person is told to ask for help, and nothing was written. */
  | { kind: 'refused'; why: 'needs-help' }

const HANDLE_BYTES = 16

/** The address as a carried-over ledger is keyed by it: trimmed and lowercased. */
function asOwnerKey(email: string): string {
  return email.trim().toLowerCase()
}

async function knownUser(
  db: D1Database,
  signIn: VouchedSignIn,
): Promise<number | null> {
  const row = await db
    .prepare('SELECT user_id FROM user_identities WHERE provider = ? AND subject = ?')
    .bind(signIn.provider, signIn.subject)
    .first<{ user_id: number }>()
  return row?.user_id ?? null
}

/** Brings a known sign-in's address, refresh token and last use up to date, and the person's address with it. */
async function touch(
  db: D1Database,
  signIn: VouchedSignIn,
  userId: number,
  at: string,
): Promise<void> {
  const statements = [
    db
      .prepare(
        `UPDATE user_identities
         SET email = COALESCE(?, email),
             email_is_relay = CASE WHEN ? IS NULL THEN email_is_relay ELSE ? END,
             apple_refresh_token = COALESCE(?, apple_refresh_token),
             last_used_at = ?
         WHERE provider = ? AND subject = ?`,
      )
      .bind(
        signIn.email,
        signIn.email,
        signIn.emailIsRelay ? 1 : 0,
        signIn.refreshToken,
        at,
        signIn.provider,
        signIn.subject,
      ),
  ]
  if (signIn.email !== null) {
    statements.push(db.prepare('UPDATE users SET email = ? WHERE id = ?').bind(signIn.email, userId))
  }
  await db.batch(statements)
}

/**
 * A new person and their first sign-in, in one batch. The sign-in takes the number the `users` insert was given, and is
 * the only place a sign-in is inserted as someone's first: the database refuses a second first sign-in for one person,
 * and never lets an update set the mark.
 */
async function createUser(
  db: D1Database,
  signIn: VouchedSignIn,
  at: string,
): Promise<number> {
  const handle = base64urlEncode(crypto.getRandomValues(new Uint8Array(HANDLE_BYTES)))
  const [, identity] = await db.batch<{ user_id: number }>([
    db.prepare('INSERT INTO users (email, not_entitled_since, created_at) VALUES (?, ?, ?)').bind(signIn.email, at, at),
    db
      .prepare(
        `INSERT INTO user_identities (provider, subject, user_id, handle, email, email_is_relay, apple_team_id,
                                      apple_refresh_token, is_first, added_at, last_used_at)
         VALUES (?, ?, last_insert_rowid(), ?, ?, ?, ?, ?, 1, ?, ?)
         RETURNING user_id`,
      )
      .bind(
        signIn.provider,
        signIn.subject,
        handle,
        signIn.email,
        signIn.emailIsRelay ? 1 : 0,
        signIn.appleTeamId,
        signIn.refreshToken,
        at,
        at,
      ),
  ])
  const userId = identity?.results[0]?.user_id
  if (typeof userId !== 'number') throw new Error('sign-in: the new person was not created')
  return userId
}

export async function findOrCreateUser(
  db: D1Database,
  signIn: VouchedSignIn,
  now: Date = new Date(),
): Promise<FoundUser> {
  const at = now.toISOString()
  const known = await knownUser(db, signIn)
  if (known !== null) {
    await touch(db, signIn, known, at)
    return { kind: 'found', userId: known }
  }
  if (signIn.provider === 'google' && signIn.email !== null) {
    const holder = await createD1UserRepository({ DB: db }).findByOwner(asOwnerKey(signIn.email))
    if (holder !== null && isCarriedOver(holder)) return { kind: 'refused', why: 'needs-help' }
  }
  try {
    return { kind: 'created', userId: await createUser(db, signIn, at) }
  } catch (error) {
    // The same sign-in, arriving twice at once, creates one person: the batch that lost rolled back as a whole, and
    // the winner's sign-in is on file now.
    const winner = await knownUser(db, signIn)
    if (winner === null) throw error
    return { kind: 'found', userId: winner }
  }
}
