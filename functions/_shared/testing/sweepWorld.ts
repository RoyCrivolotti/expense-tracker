/**
 * The daily sweep over the real migrations, with Apple in memory and a moment the test moves. People, sign-ins,
 * subscriptions and tags are written straight on the tables, as each case needs them; everything is invented. The test
 * hands in the database, which only Node has.
 */
import { runSweep, type SweepDeps } from '../sweep/entitlementSweep'
import type { SweepReport } from '../sweep/sweepReport'
import { backupBucket } from './backupBucket'
import { createStoreWorld, type StoreSqlite, type StoreWorld } from './storeWorld'

export const DAY = 86_400_000
export const iso = (ms: number) => new Date(ms).toISOString()

/** Long enough for the note key's check, and plainly not a secret. */
export const NOTE_KEY = 'free-month-note-key-for-tests-only-0000'

export interface PersonFields {
  clock?: number | null
  created?: number
  free?: string
  monthBegan?: number
  /** Whether they pressed Start; the store routes are closed until they have. */
  started?: boolean
  /** A sign-in of this provider; `apple` with a refresh token, so a removal must end it at Apple. */
  signIn?: 'google' | 'apple' | 'review'
}

export interface RowFields {
  id: string
  environment?: 'Production' | 'Sandbox'
  status?: number
  expires?: number | null
  grace?: number | null
  autoRenew?: 0 | 1
  revoked?: number | null
  checked?: number
  bound?: number
}

export type RunOptions = Partial<SweepDeps> & {
  removing?: boolean
  /** `SWEEP_MAX_REMOVALS` as set, text included. */
  max?: number | string
  /** Stands between the sweep and the database, to make some of its reads fail. */
  db?: (d1: D1Database) => D1Database
}

export interface SweepWorld {
  s: StoreWorld
  sqlite: StoreSqlite
  bucket: ReturnType<typeof backupBucket>
  person(fields?: PersonFields): number
  row(
    userId: number,
    fields: RowFields,
  ): void
  tag(userId: number): string
  exists(userId: number): boolean
  clockOf(userId: number): string | null
  run(options?: RunOptions): Promise<SweepReport>
  lineOf(
    report: SweepReport,
    userId: number,
  ): SweepReport['people'][number] | undefined
}

let serial = 0

/** A person, with one sign-in of `signIn`'s provider; an Apple one holds a refresh token, as a real one would. */
function addPerson(
  sqlite: StoreSqlite,
  now: number,
  { clock, created, free, monthBegan, started = true, signIn = 'google' }: PersonFields,
): number {
  const at = iso(created ?? now - 200 * DAY)
  const since = clock === undefined ? at : clock === null ? null : iso(clock)
  const { id } = sqlite
    .prepare(
      `INSERT INTO users (email, free_reason, not_entitled_since, free_month_began_at, welcomed_at, created_at)
       VALUES ('person@example.com', ?, ?, ?, ?, ?) RETURNING id`,
    )
    .get(free ?? null, since, monthBegan === undefined ? null : iso(monthBegan), started ? at : null, at) as {
    id: number
  }
  serial += 1
  sqlite
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, apple_refresh_token, added_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(signIn, `subject-${serial}`, id, `handle-${serial}`, signIn === 'apple' ? `refresh-${serial}` : null, at, at)
  return id
}

/** A subscription row as Keel holds it; left out, an expired Production one checked a day ago. */
function addRow(
  sqlite: StoreSqlite,
  now: number,
  userId: number,
  f: RowFields,
): void {
  const at = (
    ms: number | null | undefined,
    otherwise: number | null,
  ) => (ms === undefined ? (otherwise === null ? null : iso(otherwise)) : ms === null ? null : iso(ms))
  const checked = iso(f.checked ?? now - DAY)
  sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         grace_expires_at, auto_renew, in_intro_offer, revoked_at, apple_signed_at, checked_at, bound_at)
       VALUES (?, ?, ?, 'test_monthly', ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .run(
      f.id,
      userId,
      f.environment ?? 'Production',
      f.status ?? 2,
      at(f.expires, now - 100 * DAY),
      at(f.grace, null),
      f.autoRenew ?? 0,
      at(f.revoked, null),
      checked,
      checked,
      iso(f.bound ?? now - 300 * DAY),
    )
}

export function createSweepWorld(
  database: { sqlite: StoreSqlite; d1: D1Database },
  now: number,
): SweepWorld {
  const { sqlite } = database
  const s = createStoreWorld(database, new Date(now))
  const bucket = backupBucket()
  const one = (sql: string) => sqlite.prepare(sql)
  return {
    s,
    sqlite,
    bucket,
    person: (fields = {}) => addPerson(sqlite, s.now.getTime(), fields),
    row: (
      userId,
      fields,
    ) => addRow(sqlite, s.now.getTime(), userId, fields),
    tag: (userId) => {
      serial += 1
      const tag = `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
      one('INSERT INTO store_tokens (token, user_id, created_at) VALUES (?, ?, ?)').run(tag, userId, iso(0))
      return tag
    },
    exists: (userId) => one('SELECT 1 FROM users WHERE id = ?').get(userId) !== undefined,
    clockOf: (userId) => s.clockOf(userId),
    run: ({ removing = true, max, db, ...deps } = {}) => {
      s.env = {
        ...s.env,
        BACKUPS: bucket.binding,
        FREE_MONTH_NOTE_KEY: NOTE_KEY,
        REMOVE_UNENTITLED: removing ? '1' : '',
        SWEEP_MAX_REMOVALS: max === undefined ? '' : String(max),
      }
      const env = db ? { ...s.env, DB: db(s.env.DB) } : s.env
      return runSweep({ env, apple: s.apple, clock: () => s.now, backupWhole: true, ...deps })
    },
    lineOf: (
      report,
      userId,
    ) => report.people.find((p) => p.person === userId),
  }
}
