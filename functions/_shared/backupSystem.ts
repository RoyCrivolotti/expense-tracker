/**
 * The daily export of the tables that say who owns what (docs/BACKUPS.md). The per-owner backups hold ledgers only, so
 * without it a database rebuilt from them would hold ledgers that nothing says whose sign-in opens. It is filed like an
 * owner's backup, under `_system/<date>/`, so it is pruned and measured with them.
 */
import type { BackupStore } from '#src/domain/ports/backupStore.ts'
import { SYSTEM_OWNER, manifestKey, systemTablesKey } from './backupKeys'

/**
 * The columns kept, table by table, in the order a restore inserts them. A column is exported because it is named here,
 * never because a table has it: one added later stays out until someone decides, and a test fails until they do.
 */
export const SYSTEM_COLUMNS = {
  users: [
    'id',
    'legacy_owner',
    'email',
    'free_reason',
    'not_entitled_since',
    'welcomed_at',
    'created_at',
    'terms_version',
    'free_month_began_at',
  ],
  user_identities: [
    'provider',
    'subject',
    'user_id',
    'handle',
    'email',
    'email_is_relay',
    'apple_team_id',
    'apple_transfer_sub',
    'is_first',
    'added_at',
    'last_used_at',
  ],
  apple_subscriptions: [
    'original_transaction_id',
    'user_id',
    'environment',
    'product_id',
    'status',
    'expires_at',
    'grace_expires_at',
    'auto_renew',
    'in_intro_offer',
    'revoked_at',
    'apple_signed_at',
    'checked_at',
    'last_notice_type',
    'last_notice_subtype',
    'last_notice_at',
    'bound_at',
  ],
  store_tokens: ['token', 'user_id', 'created_at'],
  // Kept so that a database rebuilt from the export gives nobody a second free month; pruned with the export.
  free_month_notes: ['account_hash', 'began_at', 'delete_at'],
  // With the notes, so a rebuilt database refuses another key just as this one does.
  free_month_key: ['check_value', 'recorded_at'],
} as const

export type SystemTable = keyof typeof SYSTEM_COLUMNS

export const LEFT_OUT_COLUMNS: Partial<Record<SystemTable, Record<string, string>>> = {
  user_identities: {
    apple_refresh_token: 'it acts on the person’s Apple account, and signing in again gets a new one',
  },
}

/** Tables with a `user_id` that are not exported, each with why. */
export const LEFT_OUT_TABLES: Record<string, string> = {
  sessions: 'after a restore everyone signs in again',
  sign_in_flows: 'a trip to a provider lives for minutes',
}

export type SystemRow = Record<string, string | number | null>

export type SystemTables = Record<SystemTable, SystemRow[]> & {
  /** The highest number ever given to a person, which a removed one may have held. */
  highestUserNumber: number
}

export const SYSTEM_FORMAT = 1

export interface SystemManifest {
  systemFormat: typeof SYSTEM_FORMAT
  dateKey: string
  finishedAt: string
  rows: Record<SystemTable, number>
  /** Characters of the tables file. */
  bytes: number
}

export const SYSTEM_TABLES = Object.keys(SYSTEM_COLUMNS) as SystemTable[]

/** The batched read and the two writes. */
export const SYSTEM_EXPORT_OPERATIONS = 3

/** The manifest is written last: without it the day's folder is not an export. */
export async function writeSystemExport(
  store: BackupStore,
  tables: SystemTables,
  dateKey: string,
  now: Date,
): Promise<void> {
  const body = JSON.stringify(tables)
  await store.put(systemTablesKey(dateKey), body)
  const manifest: SystemManifest = {
    systemFormat: SYSTEM_FORMAT,
    dateKey,
    finishedAt: now.toISOString(),
    rows: Object.fromEntries(SYSTEM_TABLES.map((t) => [t, tables[t].length])) as Record<SystemTable, number>,
    bytes: body.length,
  }
  await store.put(manifestKey(SYSTEM_OWNER, dateKey), JSON.stringify(manifest))
}

export interface SystemExportDeps {
  store: BackupStore | null
  /** Absent in a test of the ledgers alone. */
  readSystemTables?: () => Promise<SystemTables>
}

export async function exportSystemTables(
  deps: SystemExportDeps,
  dateKey: string,
  now: Date,
): Promise<void> {
  if (!deps.store || !deps.readSystemTables) return
  await writeSystemExport(deps.store, await deps.readSystemTables(), dateKey, now)
}

/** Thrown for a ledger stored under the export's key, which would be written over it. */
export function assertOwnerKey(owner: string): void {
  if (owner === SYSTEM_OWNER) throw new Error(`"${SYSTEM_OWNER}" is the key of the sign-in export, not of a ledger`)
}
