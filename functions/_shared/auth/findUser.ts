/**
 * Who a sign-in the provider vouched for belongs to. In order:
 *
 * 1. A sign-in already on file, by the provider's own id for the person: that person. Its address and last use are
 *    brought up to date, and nothing else is read: once a sign-in is known, its address never decides anything.
 * 2. A Google address that is the key of a carried-over ledger, the ledger kept from before the app had its own
 *    sign-in. Only Google, and only when Google can vouch for the address (`googleVouchesFor`):
 *    - nobody has claimed the ledger yet: this sign-in claims it, inserted as its first sign-in. From then on step 1
 *      finds it, and the address is never used again to find anyone;
 *    - another Google account has claimed it: refused (`different-account`), and nothing is created;
 *    - Google cannot vouch for the address: refused (`needs-help`), and nothing is created, because a second, empty
 *      ledger under that address would only confuse.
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
  /**
   * `test` is the local test sign-in (`devSignIn.ts`) and `review` Apple's reviewer (`reviewSignIn.ts`). Neither vouches
   * for anybody: each only ever starts a new person of its own.
   */
  provider: SignInProvider | 'test' | 'review'
  /** The provider's own id for the person (`sub`). Never leaves the server. */
  subject: string
  /** The address the token carried, or null when it carried none (Apple after the first sign-in). */
  email: string | null
  /** Whether the provider says it has verified the address. */
  emailVerified: boolean
  /** The Workspace domain a Google token names (`hd`), or null for a consumer account and for Apple. */
  hostedDomain: string | null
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
  /** A carried-over ledger, opened by its Google account for the first time. */
  | { kind: 'claimed'; userId: number }
  /**
   * The Google address is a carried-over ledger's, and the ledger belongs to another Google account
   * (`different-account`) or Google cannot vouch for the address (`needs-help`). Nothing was written.
   */
  | { kind: 'refused'; why: 'needs-help' | 'different-account' }

const HANDLE_BYTES = 16

/** The one domain whose addresses Google holds itself. */
const GMAIL = '@gmail.com'

/** Printable ASCII and the plain space, and nothing else. */
const PLAIN_ASCII = /^[\x20-\x7E]*$/

/**
 * The address as a carried-over ledger is keyed by it, trimmed and lowercased, or null when it holds anything but plain
 * ASCII. Lowercasing and trimming are Unicode-aware: the Kelvin sign lowercases to `k`, and `trim` drops a no-break
 * space, so an address that is not the key could otherwise be read as the key. On plain ASCII they change only spaces
 * and the letters A to Z.
 */
function asOwnerKey(email: string): string | null {
  return PLAIN_ASCII.test(email) ? email.trim().toLowerCase() : null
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
 * The insert that attaches `signIn` as a person's first sign-in: to `userId`, or, when it is null, to the person the
 * `users` insert just before it in the same batch made. It is the only place a sign-in is inserted as someone's first:
 * the database refuses a second first sign-in for one person, and never lets an update set the mark.
 */
function insertFirstSignIn(
  db: D1Database,
  signIn: VouchedSignIn,
  userId: number | null,
  at: string,
): D1PreparedStatement {
  const handle = base64urlEncode(crypto.getRandomValues(new Uint8Array(HANDLE_BYTES)))
  return db
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, email, email_is_relay, apple_team_id,
                                    apple_refresh_token, is_first, added_at, last_used_at)
       VALUES (?, ?, COALESCE(?, last_insert_rowid()), ?, ?, ?, ?, ?, 1, ?, ?)
       RETURNING user_id`,
    )
    .bind(
      signIn.provider,
      signIn.subject,
      userId,
      handle,
      signIn.email,
      signIn.emailIsRelay ? 1 : 0,
      signIn.appleTeamId,
      signIn.refreshToken,
      at,
      at,
    )
}

/** A new person and their first sign-in, in one batch: the sign-in takes the number the `users` insert was given. */
async function createUser(
  db: D1Database,
  signIn: VouchedSignIn,
  at: string,
): Promise<number> {
  const [, identity] = await db.batch<{ user_id: number }>([
    db.prepare('INSERT INTO users (email, not_entitled_since, created_at) VALUES (?, ?, ?)').bind(signIn.email, at, at),
    insertFirstSignIn(db, signIn, null, at),
  ])
  const userId = identity?.results[0]?.user_id
  if (typeof userId !== 'number') throw new Error('sign-in: the new person was not created')
  return userId
}

/**
 * Google's own rule for when its word on an address can be taken: it has verified the address, and the address is a
 * Gmail one or the token names the Workspace domain (`hd`) that holds it. Any other address can be registered as a
 * Google account by someone who does not hold its mailbox, so Google does not vouch for it.
 */
function googleVouchesFor(
  signIn: VouchedSignIn,
  key: string,
): boolean {
  return signIn.emailVerified && (key.endsWith(GMAIL) || (signIn.hostedDomain ?? '') !== '')
}

async function hasFirstSignIn(
  db: D1Database,
  userId: number,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS found FROM user_identities WHERE user_id = ? AND is_first = 1')
    .bind(userId)
    .first<{ found: number }>()
  return row !== null
}

const DIFFERENT_ACCOUNT: FoundUser = { kind: 'refused', why: 'different-account' }

/**
 * Attaches `signIn` to the carried-over person `userId` as their first sign-in, unless they have one. A ledger is
 * claimed once: the first sign-in is never removed, and the unique index on it refuses a second, so of two claims that
 * both read "unclaimed" the database lets one through.
 */
async function claim(
  db: D1Database,
  signIn: VouchedSignIn,
  userId: number,
  at: string,
): Promise<FoundUser> {
  if (await hasFirstSignIn(db, userId)) return DIFFERENT_ACCOUNT
  try {
    await insertFirstSignIn(db, signIn, userId, at).run()
    return { kind: 'claimed', userId }
  } catch (error) {
    // Another claim got there first. The same account, arriving twice, is that person now; any other is refused.
    const winner = await knownUser(db, signIn)
    if (winner !== null) return { kind: 'found', userId: winner }
    if (await hasFirstSignIn(db, userId)) return DIFFERENT_ACCOUNT
    throw error
  }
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
  const key = signIn.provider === 'google' && signIn.email !== null ? asOwnerKey(signIn.email) : null
  if (key !== null) {
    const holder = await createD1UserRepository({ DB: db }).findByOwner(key)
    if (holder !== null && isCarriedOver(holder)) {
      if (!googleVouchesFor(signIn, key)) return { kind: 'refused', why: 'needs-help' }
      return claim(db, signIn, holder.id, at)
    }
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
