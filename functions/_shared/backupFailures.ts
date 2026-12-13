import type { BackupAlerts } from '#src/domain/ports/backupAlerts.ts'

/** One owner whose backup threw, or the export of the sign-in tables. */
export interface OwnerFailure {
  owner: string
  error: unknown
  /** The export of the sign-in tables, which is no owner's ledger and is not counted among them. */
  system?: boolean
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Says which owners have no backup today, then throws so the invocation shows as failed. Called once the other owners
 * have been backed up: one ledger that cannot be read must not take the rest down with it, nor pass unnoticed.
 */
export async function reportFailedBackups(
  alerts: BackupAlerts,
  dateKey: string,
  ownerCount: number,
  failures: OwnerFailure[],
): Promise<void> {
  const [first] = failures
  if (!first) return
  for (const { owner, error } of failures) {
    try {
      await alerts.onBackupFailed({ owner, dateKey, reason: reasonOf(error) })
    } catch {
      // The failure below is what matters; an alert that could not be sent must not replace it.
    }
  }
  throw new Error(`backup: ${summaryOf(dateKey, ownerCount, failures)}`, { cause: first.error })
}

function summaryOf(
  dateKey: string,
  ownerCount: number,
  failures: OwnerFailure[],
): string {
  const ledgers = failures.filter((f) => !f.system)
  const named = ledgers.map(({ owner, error }) => `${owner} (${reasonOf(error)})`).join(', ')
  const parts =
    ledgers.length > 0 ? [`${ledgers.length} of ${ownerCount} owner(s) have no backup for ${dateKey}: ${named}`] : []
  for (const { system, error } of failures) {
    if (system) parts.push(`the sign-in tables have no export for ${dateKey} (${reasonOf(error)})`)
  }
  return parts.join('; ')
}
