/**
 * Several people with something in every table, for the tests of removing one of them (`auth/removeUser.ts`). No two
 * have the same amounts, dates or counts, some share an address, and one number is the start of another (7 and 70), so
 * a statement that reaches too far shows. Written straight on the tables; the test hands in the database, which only
 * Node has. Everything here is invented.
 */
import { personKey } from '../auth/rateCounter'
import { put, seedLedgerOf, type PeopleSqlite, type PhotoBucket } from './peopleLedger'

export interface PersonSeed {
  id: number
  /** The address a carried-over ledger is keyed by. */
  legacyOwner?: string
  email?: string
  free?: string
}

export interface SubscriptionSeed {
  environment?: 'Production' | 'Sandbox'
  status?: number
  autoRenew?: 0 | 1
  expires?: string
}

/** A subscription row as a claim leaves it; the fields left out are a paid, renewing one. */
export function seedSubscription(
  db: PeopleSqlite,
  userId: number | null,
  originalTransactionId: string,
  {
    environment = 'Production',
    status = 1,
    autoRenew = 1,
    expires = '2027-06-01T00:00:00.000Z',
  }: SubscriptionSeed = {},
): void {
  put(db, 'apple_subscriptions', {
    original_transaction_id: originalTransactionId,
    user_id: userId,
    environment,
    product_id: 'test_monthly',
    status,
    expires_at: expires,
    auto_renew: autoRenew,
    in_intro_offer: 0,
    apple_signed_at: '2027-05-01T00:00:00.000Z',
    checked_at: '2027-05-01T00:00:00.000Z',
    bound_at: '2027-04-01T00:00:00.000Z',
  })
}

/**
 * A person with their ledger and something in every table of the sign-in and the subscription: two sign-ins, a session
 * that is live and holds a proof, one that was signed out and holds one too, a trip they started, a trip that found
 * them, and a subscription that has ended. Names end in `n`.
 */
export function seedPerson(
  db: PeopleSqlite,
  photos: PhotoBucket,
  person: PersonSeed,
  n: number,
): void {
  const { id } = person
  const at = `2027-01-0${1 + (n % 9)}T00:00:00.000Z`
  put(db, 'users', {
    id,
    legacy_owner: person.legacyOwner ?? null,
    email: person.email ?? `person-${n}@example.com`,
    free_reason: person.free ?? null,
    not_entitled_since: person.free === undefined ? at : null,
    welcomed_at: at,
    created_at: at,
  })
  seedLedgerOf(db, photos, person.legacyOwner ?? `u${id}`, n)
  for (const [provider, first] of [
    ['google', 1],
    ['apple', 0],
  ] as const) {
    put(db, 'user_identities', {
      provider,
      subject: `${provider}-sub-${n}`,
      user_id: id,
      handle: `${provider}-handle-${n}`,
      email: person.email ?? `person-${n}@example.com`,
      apple_refresh_token: provider === 'apple' ? `refresh-${n}` : null,
      is_first: first,
      added_at: at,
      last_used_at: at,
    })
  }
  const session = { user_id: id, provider: 'google', surface: 'web', created_at: at, last_seen_at: at }
  const lasts = { idle_expires_at: '2099-01-01T00:00:00.000Z', expires_at: '2099-06-01T00:00:00.000Z' }
  const proof = { proved_at: at, proved_provider: 'google', proved_subject: `google-sub-${n}` }
  put(db, 'sessions', { token_hash: `live-${n}`, ...session, ...lasts, ...proof })
  const out = { ended_at: at, ended_why: 'signed-out' }
  put(db, 'sessions', { token_hash: `signed-out-${n}`, ...session, ...lasts, ...proof, ...out })
  const trip = { provider: 'google', surface: 'web', phase: 'returned', nonce: 'n', challenge: 'c', created_at: at }
  const started = { user_id: id, session_hash: `live-${n}`, proved_subject: `google-sub-${n}` }
  put(db, 'sign_in_flows', { state_hash: `prove-${n}`, mode: 'prove', ...trip, ...started, expires_at: at })
  put(db, 'sign_in_flows', { state_hash: `in-${n}`, mode: 'sign-in', ...trip, resolved_user_id: id, expires_at: at })
  put(db, 'sign_in_attempts', { bucket: 'store-claim', who: personKey(id), minute: n, n })
  put(db, 'store_tokens', { token: `tag-${n}`, user_id: id, created_at: at })
  seedSubscription(db, id, `200000000000${1000 + n}`, { status: 2, autoRenew: 0 })
}

/** Every table and column of the database, so a table nobody thought of is looked at too. */
function tablesOf(db: PeopleSqlite): { name: string; columns: string[] }[] {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string }[]
  return tables.map(({ name }) => ({
    name,
    columns: (db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((c) => c.name),
  }))
}

/** Every row of every table as text, by table. */
export function everything(db: PeopleSqlite): Record<string, string[]> {
  return Object.fromEntries(
    tablesOf(db).map(({ name }) => [
      name,
      db
        .prepare(`SELECT * FROM ${name}`)
        .all()
        .map((row) => JSON.stringify(row))
        .sort(),
    ]),
  )
}

/** The columns that say whose a row is. One of a new name is found by its ending. */
const NAMES_A_PERSON = /^(owner|email|who)$|user_id$/

/** How many rows each table holds that name somebody: by their number, or by the key of their ledger. */
export function rowsNamed(
  db: PeopleSqlite,
  { userId, owner }: { userId: number; owner: string },
): Record<string, number> {
  const found: Record<string, number> = {}
  for (const { name, columns } of tablesOf(db)) {
    const naming = columns.filter((column) => NAMES_A_PERSON.test(column) || (name === 'users' && column === 'id'))
    if (naming.length === 0) continue
    const value = (column: string) => {
      if (column === 'who') return personKey(userId)
      return column === 'owner' || column === 'email' ? owner : userId
    }
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${name} WHERE ${naming.map((column) => `${column} = ?`).join(' OR ')}`)
      .get(...naming.map(value)) as { n: number }
    found[name] = row.n
  }
  return found
}
