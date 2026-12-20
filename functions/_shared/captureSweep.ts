/**
 * The daily clean-up of what capture keeps of a bank notification (docs/CAPTURE.md, "What is stored"), for every person
 * at once, whether or not they have a `users` row.
 *
 * - The text of a push goes `BODY_KEEP_DAYS` after it arrived, with the payment's copy of it when that copy is the
 *   message and not a shop's name. A payment still waiting keeps its amount, its day and a shop's name.
 * - A decided payment's numbers and card digits go a day after the decision. The write that records what was learned
 *   clears them, and learning is best effort, so they stay only when it failed.
 *
 * All of it is one batch: a run is done whole or not at all, a second run finds nothing left, and a run that was missed is
 * made up by the next. Nothing it clears is in any backup, so a night whose backup failed loses nothing by it.
 */
import { BODY_KEEP_DAYS } from '#src/domain/ports/captureEvents.ts'
import { BLANK_OLD_TEXT_SQL, CLEAR_DECIDED_NUMBERS_SQL, FORGET_OLD_MESSAGES_SQL } from './capture/captureSweepSql'

/** Rows of each kind one run may change. What is over it waits for the next run. */
export const MAX_ROWS_PER_RUN = 5_000

const DAY_MS = 24 * 60 * 60 * 1000

/** Returns the line to log: counts only, nothing about anyone. A failure throws, and nothing was changed. */
export async function clearOldCaptureText(
  db: D1Database,
  now: Date = new Date(),
  maxRows: number = MAX_ROWS_PER_RUN,
): Promise<string> {
  const textBefore = new Date(now.getTime() - BODY_KEEP_DAYS * DAY_MS).toISOString()
  const decidedBefore = new Date(now.getTime() - DAY_MS).toISOString()
  // The copies first: they are told from a shop's name by the text the next statement blanks.
  const steps: Array<[what: string, statement: D1PreparedStatement]> = [
    ['message(s) forgotten', db.prepare(FORGET_OLD_MESSAGES_SQL).bind(textBefore, maxRows)],
    ['notification text(s) blanked', db.prepare(BLANK_OLD_TEXT_SQL).bind(textBefore, maxRows)],
    ['decided notification(s) cleared of numbers', db.prepare(CLEAR_DECIDED_NUMBERS_SQL).bind(decidedBefore, maxRows)],
  ]
  const results = await db.batch(steps.map(([, statement]) => statement))
  const counts = results.map((result) => result.meta.changes)
  const line = steps.map(([what], i) => `${counts[i]} ${what}`).join(', ')
  return `capture: ${line}${counts.some((n) => n >= maxRows) ? '; more may be waiting for the next run' : ''}`
}
