import { createBackupDeps, scheduledBackup, type ScheduledBackup } from '#functions/_shared/backupService.ts'
import { clearOldCaptureText } from '#functions/_shared/captureSweep.ts'
import { clearEndedSignIns } from '#functions/_shared/endedSignIns.ts'
import type { Env } from '#functions/_shared/env.ts'
import { clearWhatNobodyLeft } from '#functions/_shared/leftBehind.ts'
import { sweepEntitlements } from '#functions/_shared/sweep/entitlementSweep.ts'
import { runJobs } from './runJobs'

async function backup(env: Env): Promise<ScheduledBackup> {
  const deps = createBackupDeps(env)
  if (!deps.store) return { line: 'backup: BACKUPS binding not configured — skipping', whole: false }
  return scheduledBackup({ ...deps, store: deps.store })
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext,
  ) {
    let whole = false
    // The backup first: it matters most, so a run that is cut short loses the clean-up, which the next one makes up.
    await runJobs([
      async () => {
        const done = await backup(env)
        whole = done.whole
        return done.line
      },
      () => clearEndedSignIns(env.DB),
      // Capture is in no backup, so what this clears never waits for a whole one.
      () => clearOldCaptureText(env.DB),
      // A row deleted here comes back only from today's backup, so the check waits for a day that has a whole one.
      async () => (whole ? clearWhatNobodyLeft(env) : 'left behind: not looked for, since today’s backup is not whole'),
      // Last: it reports every night, and removes nobody on a night without a whole backup.
      () => sweepEntitlements(env, whole),
    ])
  },
}
