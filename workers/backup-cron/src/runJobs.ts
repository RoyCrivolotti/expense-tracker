/** One piece of the daily run. Returns the line to log. */
export type Job = () => Promise<string>

/**
 * Runs each job and logs its line. One that fails stops none after it; once all have run the first failure is thrown,
 * so the cron run shows as failed, and any other is logged.
 */
export async function runJobs(jobs: readonly Job[]): Promise<void> {
  const failures: unknown[] = []
  for (const job of jobs) {
    try {
      console.warn(await job())
    } catch (error) {
      failures.push(error)
    }
  }
  for (const error of failures.slice(1)) console.error(error)
  if (failures.length > 0) throw failures[0]
}
