import { createBackupDeps, runScheduledBackup } from '#functions/_shared/backupService.ts'
import { clearEndedSignIns } from '#functions/_shared/endedSignIns.ts'
import type { Env } from '#functions/_shared/env.ts'
import { runJobs } from './runJobs'

async function backup(env: Env): Promise<string> {
  const deps = createBackupDeps(env)
  if (!deps.store) return 'backup: BACKUPS binding not configured — skipping'
  return runScheduledBackup({ ...deps, store: deps.store })
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext,
  ) {
    // The backup first: it matters most, so a run that is cut short loses the clean-up, which the next one makes up.
    await runJobs([() => backup(env), () => clearEndedSignIns(env.DB)])
  },
}
