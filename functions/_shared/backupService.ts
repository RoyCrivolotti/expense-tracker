import type { BackupAlerts } from '#src/domain/ports/backupAlerts.ts'
import type { BackupStore } from '#src/domain/ports/backupStore.ts'
import type { ExpenseRepository } from '#src/domain/ports/expenseRepository.ts'
import { createBackupAlerts } from './adapters/createBackupAlerts'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'
import { readSystemTables } from './adapters/d1SystemTables'
import { createR2BackupStore } from './adapters/r2BackupStore'
import { SYSTEM_OWNER, ownerBackupKey } from './backupKeys'
import type { BackupPolicy } from './backupPolicy'
import { reportFailedBackups, type OwnerFailure } from './backupFailures'
import { maybeAlertBucketUsage, pruneBackups } from './backupHousekeeping'
import { resolveBackupPolicy } from './backupPolicy'
import { assertOwnerKey, exportSystemTables, type SystemTables } from './backupSystem'
import { runChunkedBackups } from './chunkedBackup'
import { resolveChunkedBackup, type ChunkedBackupSettings } from './chunkedBackupSettings'
import { readOwnerRevision } from './dbRevision'
import type { Env } from './env'

export interface BackupRunResult {
  owners: number
  dateKey: string
  pruned: number
  /** Bytes in the bucket once the day's backups were written, before anything old was pruned. */
  usedBytes: number
}

export interface BackupDeps {
  repo: ExpenseRepository
  store: BackupStore | null
  alerts: BackupAlerts
  policy: BackupPolicy
  /** Absent means the daily single-file snapshot, as before chunked mode existed. */
  chunked?: ChunkedBackupSettings
  /** The owner's dataset revision, which a chunked backup compares across its run. */
  readRevision?: (owner: string) => Promise<string>
  /** The tables that say who owns what, exported beside the ledgers. */
  readSystemTables?: () => Promise<SystemTables>
}

async function backupOwner(
  deps: BackupDeps,
  owner: string,
  dateKey: string,
): Promise<{ snapshotBytes: number }> {
  if (!deps.store) return { snapshotBytes: 0 }
  assertOwnerKey(owner)
  const dataset = await deps.repo.loadDataset(owner)
  const body = JSON.stringify(dataset)
  if (body.length > deps.policy.maxSnapshotBytes) {
    await deps.alerts.onLargeSnapshot({
      owner,
      bytes: body.length,
      limit: deps.policy.maxSnapshotBytes,
    })
  }
  await deps.store.put(ownerBackupKey(owner, dateKey), body)
  return { snapshotBytes: body.length }
}

export async function runAllBackups(deps: BackupDeps): Promise<BackupRunResult> {
  const dateKey = new Date().toISOString().slice(0, 10)
  const owners = await deps.repo.listOwners()
  const failures: OwnerFailure[] = []
  for (const owner of owners) {
    try {
      await backupOwner(deps, owner, dateKey)
    } catch (error) {
      failures.push({ owner, error })
    }
  }
  try {
    await exportSystemTables(deps, dateKey, new Date())
  } catch (error) {
    failures.push({ owner: SYSTEM_OWNER, error, system: true })
  }
  try {
    // The bucket is measured before pruning: afterwards it is under its cap by construction, and never alerts.
    const usedBytes = await maybeAlertBucketUsage(deps)
    const pruned = await pruneBackups(deps, dateKey, owners)
    return { owners: owners.length, dateKey, pruned, usedBytes }
  } finally {
    await reportFailedBackups(deps.alerts, dateKey, owners.length, failures)
  }
}

/** What one invocation of the backup did, and whether every owner has today's backup now. */
export interface ScheduledBackup {
  line: string
  whole: boolean
}

/**
 * What the cron worker runs: the daily single-file snapshot, unless `BACKUP_MODE=chunked` is set on the worker,
 * in which case one invocation's share of the resumable backup. Returns the line to log.
 */
export async function runScheduledBackup(deps: BackupDeps & { store: BackupStore }): Promise<string> {
  return (await scheduledBackup(deps)).line
}

/** The same, saying too whether the day's backup is whole. A backup that fails for some owner throws. */
export async function scheduledBackup(deps: BackupDeps & { store: BackupStore }): Promise<ScheduledBackup> {
  if (deps.chunked?.enabled) {
    const result = await runChunkedBackups({ ...deps, store: deps.store, chunked: deps.chunked })
    const state = result.complete ? 'complete' : 'continues in the next invocation'
    const failed =
      result.failed > 0 ? `; ${result.failed} owner(s) have no backup today because the ledger kept changing` : ''
    return {
      line: `backup (chunked): ${result.owners} owner(s) for ${result.dateKey}, ${state}${failed}; pruned ${result.pruned}; ${result.usedBytes} bytes stored`,
      whole: result.complete,
    }
  }
  const result = await runAllBackups(deps)
  return {
    line: `backup: wrote ${result.owners} owner(s) for ${result.dateKey}; pruned ${result.pruned}; ${result.usedBytes} bytes stored`,
    whole: true,
  }
}

/** Wire Cloudflare adapters from Pages/Worker env bindings. */
export function createBackupDeps(env: Env): BackupDeps {
  return {
    repo: createD1ExpenseRepository(env),
    store: env.BACKUPS ? createR2BackupStore(env.BACKUPS) : null,
    alerts: createBackupAlerts(env),
    policy: resolveBackupPolicy(env),
    chunked: resolveChunkedBackup(env),
    readRevision: async (owner) => (await readOwnerRevision(env.DB, owner)).token,
    readSystemTables: () => readSystemTables(env.DB),
  }
}
