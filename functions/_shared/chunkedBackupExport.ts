import { SYSTEM_OWNER, manifestKey } from './backupKeys'
import type { OwnerFailure } from './backupFailures'
import { SYSTEM_EXPORT_OPERATIONS, exportSystemTables } from './backupSystem'
import { spend, type ChunkedDeps, type StepBudget } from './chunkedBackupState'

/** The export of the sign-in tables, once a day: a later invocation finds its manifest and spends nothing on it. */
export async function exportOnce(
  deps: ChunkedDeps,
  dateKey: string,
  budget: StepBudget,
  existing: ReadonlySet<string>,
  now: Date,
): Promise<OwnerFailure | null> {
  if (!deps.readSystemTables || existing.has(manifestKey(SYSTEM_OWNER, dateKey))) return null
  spend(budget, SYSTEM_EXPORT_OPERATIONS)
  try {
    await exportSystemTables(deps, dateKey, now)
    return null
  } catch (error) {
    return { owner: SYSTEM_OWNER, error, system: true }
  }
}
