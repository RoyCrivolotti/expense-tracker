/** A person's line in the sweep's report: counts only, by number (`sweepReport.ts`). */
import { ownerOf } from '#src/domain/users.ts'
import type { Env } from '../env'
import { storedTimeMs } from '../storedTime'
import { countsOf, subscriptionsOf } from './sweepReads'
import type { Due } from './sweepPerson'
import type { PersonLine } from './sweepReport'

type LineDeps = { env: Pick<Env, 'DB'>; clock: () => Date }

const REMOVING: ReadonlySet<PersonLine['outcome']> = new Set(['removed', 'would-remove'])

export async function lineOf(
  deps: LineDeps,
  due: Due,
  outcome: PersonLine['outcome'],
  why: string,
): Promise<PersonLine> {
  const { user } = due
  const { DB: db } = deps.env
  const rows = (await subscriptionsOf(db, [user.id])).get(user.id) ?? []
  const { tags, payments } = await countsOf(db, user, ownerOf(user))
  const production = rows.filter((r) => r.environment === 'Production').length
  return {
    ...bareLine(deps, due, outcome, why),
    payments,
    subscriptions: { production, sandbox: rows.length - production },
    tags,
    readFirst: REMOVING.has(outcome) && (rows.length > 0 || tags > 0),
  }
}

/** The line, or one without its counts when they cannot be read: a report line must never be what fails the night. */
export async function safeLine(
  deps: LineDeps,
  due: Due,
  outcome: PersonLine['outcome'],
  why: string,
): Promise<PersonLine> {
  try {
    return await lineOf(deps, due, outcome, why)
  } catch {
    return bareLine(deps, due, outcome, why)
  }
}

/** What is known of them without reading the database again. Read first when it cannot be told that they need not be. */
export function bareLine(
  deps: LineDeps,
  { user, entitlement }: Due,
  outcome: PersonLine['outcome'],
  why: string,
): PersonLine {
  const since = storedTimeMs(user.notEntitledSince)
  return {
    person: user.id,
    daysWithoutAccess: Number.isNaN(since) ? null : Math.floor((deps.clock().getTime() - since) / 86_400_000),
    removeAfter: entitlement.removeAfter,
    payments: null,
    subscriptions: null,
    tags: null,
    outcome,
    why,
    readFirst: REMOVING.has(outcome),
  }
}
