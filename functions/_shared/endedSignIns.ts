/**
 * The daily clean-up of what an ended sign-in leaves behind (docs/BACKUPS.md, "What the same run clears"). It ends no
 * live session and decides nobody's access: each statement finds only rows that every reader already treats as over.
 *
 * - A device's push subscription goes `KEEP_ENDED_DAYS` after the end of the session it was saved in. Until then the
 *   next sign-in on that device takes it up again.
 * - A session's row goes when its year is up and no such subscription names it. Until then a device that still holds
 *   the cookie is told if the session is ended on purpose, however long ago it ran out.
 * - A proof, which holds the provider's id for the person, is cleared once it no longer counts.
 * - A capture key is emptied of its name, last use and secret `KEEP_ENDED_DAYS` after it was revoked.
 * - A trip to a provider that nobody finished (`sign_in_flows`) is deleted once its minutes are up. One made to confirm
 *   who somebody is holds the provider's id for them.
 * - A removed sign-in's free-month note goes on its day, a year after the removal (`auth/freeMonthNotes.ts`).
 *
 * All of it is one batch, so a run is done whole or not at all, and two at once run one after the other. Each statement
 * tests its rows as it writes them, so nothing read earlier is acted on. A run that was missed is made up by the next.
 */
import { deleteNotesPastTheirDay } from './auth/freeMonthNotes'
import { clearSpentProofs } from './auth/proof'
import { deleteSessionsPastTheirYear } from './auth/sessions'
import { deleteExpiredFlows } from './auth/signInFlows'
import { EMPTY_REVOKED_KEYS_SQL } from './capture/captureKeysSql'
import { DROP_FORGOTTEN_SUBSCRIPTIONS_SQL } from './push/pushSql'

/** How long what belongs to an ended sign-in, or a revoked key, is kept for the person coming back or asking. */
export const KEEP_ENDED_DAYS = 30
/** Rows of each kind one run may change. What is over it waits for the next run. */
export const MAX_ROWS_PER_RUN = 5_000

const DAY_MS = 24 * 60 * 60 * 1000

/** Returns the line to log: counts only, nothing about anyone. A failure throws, and nothing was changed. */
export async function clearEndedSignIns(
  db: D1Database,
  now: Date = new Date(),
  maxRows: number = MAX_ROWS_PER_RUN,
): Promise<string> {
  const endedBy = new Date(now.getTime() - KEEP_ENDED_DAYS * DAY_MS).toISOString()
  // The subscriptions first, so that a session goes in the same run as the last one that names it.
  const steps: Array<[what: string, statement: D1PreparedStatement]> = [
    ['push subscription(s) deleted', db.prepare(DROP_FORGOTTEN_SUBSCRIPTIONS_SQL).bind(endedBy, maxRows)],
    ['session(s) deleted', deleteSessionsPastTheirYear(db, now, maxRows)],
    ['proof(s) cleared', clearSpentProofs(db, now, maxRows)],
    ['revoked key(s) emptied', db.prepare(EMPTY_REVOKED_KEYS_SQL).bind(endedBy, maxRows)],
    ['unfinished sign-in(s) deleted', deleteExpiredFlows(db, now, maxRows)],
    ['free month note(s) deleted', deleteNotesPastTheirDay(db, now, maxRows)],
  ]
  const results = await db.batch(steps.map(([, statement]) => statement))
  const counts = results.map((result) => result.meta.changes)
  const line = steps.map(([what], i) => `${counts[i]} ${what}`).join(', ')
  return `ended sign-ins: ${line}${counts.some((n) => n >= maxRows) ? '; more may be waiting for the next run' : ''}`
}
