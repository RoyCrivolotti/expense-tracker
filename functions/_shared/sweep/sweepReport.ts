/**
 * What one run of the sweep did and would do, for the operator to read before ever setting `REMOVE_UNENTITLED`: in the
 * Worker's log, a line a person as each is decided, and as `_reports/sweep/<date>.json` in the backups bucket, where it
 * ages out with the backups (docs/BACKUPS.md). The stored report is written even when the run fails. A removal is logged
 * just before its batch as well as after, so a run the Worker cuts off still leaves in the log everyone it may have
 * removed. It names people by number only: no address, no name, nothing from their ledger but a count.
 */

/** What became of one person whose removal date had passed. */
export interface PersonLine {
  person: number
  /** Whole days since `not_entitled_since`, or null when it cannot be read. */
  daysWithoutAccess: number | null
  removeAfter: string | null
  /** The counts are null when an error stopped them being read. */
  payments: number | null
  subscriptions: { production: number; sandbox: number } | null
  tags: number | null
  outcome:
    | 'removed'
    /** The switch is off; every other check passed. */
    | 'would-remove'
    /** Kept tonight for a reason that may pass: Apple, a setting, a change while deciding, an error. */
    | 'kept'
    /** Kept until the operator decides: a purchase may have been made and never claimed. */
    | 'held'
    /** Kept because of the run as a whole: too many due, or tonight's backup not whole. */
    | 'waiting'
    /** They had access again; their clock was put right instead. */
    | 'corrected'
  why: string
  /**
   * Removed or would be, and once subscribed or opened the purchase sheet: they may have paid again from another Apple
   * account, which Keel cannot see until the purchase is claimed (docs/SUBSCRIPTIONS.md, "Before removal is switched on").
   */
  readFirst: boolean
  /** The kind of error that stopped their decision, when one did. */
  error?: string
  /**
   * Kept for want of an answer from Apple: how many nights in a row, tonight included (`sweepNights.ts`). From
   * `STUCK_AFTER_NIGHTS` the `why` says so too.
   */
  unansweredNights?: number
}

export interface SweepReport {
  /** The UTC day of the run, `YYYY-MM-DD`. */
  date: string
  ranAt: string
  /** Whether `REMOVE_UNENTITLED` was set. */
  removing: boolean
  /** `SWEEP_MAX_REMOVALS`, or null when it is not a whole number: then the removals step fails. */
  maxRemovals: number | null
  /** Why nobody at all was removed, when that was decided for the whole run. */
  stopped: string | null
  /** The step that failed, and who it left undecided. */
  failed: string | null
  rechecks: { due: number; stored: number; failed: number; notTheirs: number }
  clocks: { looked: number; set: number; cleared: number; unfinished: boolean }
  people: PersonLine[]
  /** Person to nights in a row without an answer from Apple, for the next night to count on from. */
  unanswered: Record<string, number>
}

/**
 * From this many nights in a row without an answer from Apple a person's line says so plainly (`sweepNights.ts`). One or
 * two nights is what an outage of Apple's or a rate limit looks like; a third in a row for one person, while the sweep
 * goes on, is a person to look at.
 */
export const STUCK_AFTER_NIGHTS = 3

export const reportKey = (date: string) => `_reports/sweep/${date}.json`

/** An error as the report names it: what kind, never the data it was about. */
export function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return typeof error
  return `${error.name}: ${error.message}`.slice(0, 120)
}

/** A person's line as the log has it, with `outcome` in place of theirs. */
function logLine(
  p: PersonLine,
  outcome: string,
): string {
  const subscriptions = p.subscriptions === null ? '?' : p.subscriptions.production + p.subscriptions.sandbox
  return (
    `sweep: person ${p.person}, ${p.daysWithoutAccess ?? '?'} days without access, ${p.payments ?? '?'} payment(s), ` +
    `${subscriptions} subscription(s), ${p.tags ?? '?'} tag(s): ${outcome}${p.readFirst ? ', read first' : ''} ` +
    `(${p.why})`
  )
}

/** Adds a person's line to the report and logs it at once. */
export function record(
  report: SweepReport,
  p: PersonLine,
): void {
  report.people.push(p)
  console.warn(logLine(p, p.outcome))
}

/**
 * Logged right before a removal's batch. With no line for the same person after it, the run was cut off in between:
 * whether they are still in `users` says if the batch was written.
 */
export function logRemoving(p: PersonLine): void {
  console.warn(logLine(p, 'removing now'))
}

/** Stores the report whole when the bucket is bound. */
export async function writeSweepReport(
  bucket: R2Bucket | undefined,
  report: SweepReport,
): Promise<void> {
  if (!bucket) {
    console.warn('sweep: BACKUPS is not bound, so the report is in this log only')
    return
  }
  await bucket.put(reportKey(report.date), JSON.stringify(report, null, 2), {
    httpMetadata: { contentType: 'application/json' },
  })
}

/** The run in one line, for the daily job's log. */
export function summary(report: SweepReport): string {
  const count = (...outcomes: PersonLine['outcome'][]) =>
    report.people.filter((p) => outcomes.includes(p.outcome)).length
  const parts = [
    `removal ${report.removing ? 'on' : 'off'}`,
    `${report.people.length} due`,
    `${count('removed')} removed`,
    `${count('would-remove')} would be`,
    `${report.people.filter((p) => p.readFirst).length} to read first`,
    `${count('kept', 'held', 'waiting')} kept`,
    `${report.people.filter((p) => p.error !== undefined).length} errors`,
    `${report.people.filter((p) => (p.unansweredNights ?? 0) >= STUCK_AFTER_NIGHTS).length} stuck`,
    `Apple asked ${report.rechecks.due} (${report.rechecks.failed} failed)`,
    `clocks set ${report.clocks.set}, cleared ${report.clocks.cleared}`,
  ]
  const why = [report.failed, report.stopped].filter((s) => s !== null).join('; ')
  return `sweep: ${parts.join(', ')}${why ? `; ${why}` : ''}`
}
