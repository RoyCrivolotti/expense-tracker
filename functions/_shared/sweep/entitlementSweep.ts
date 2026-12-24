/**
 * The daily sweep: Apple asked again about the subscriptions that may have changed, everybody's clock
 * (`users.not_entitled_since`) kept true, and the removal of whoever has had no access for 90 days (docs/SUBSCRIPTIONS.md,
 * "The daily sweep"). Nothing it removes comes back but from a backup, so each person is decided by `sweepPerson.ts`,
 * which stops at the first doubt, and a run removes nobody at all when more are due than `SWEEP_MAX_REMOVALS`.
 *
 * Apple's answers are stored only through `recheckWithApple`. Every read leaves out, in the query, the people the sweep
 * never touches (`SWEPT`).
 */
import { appleStoreApi, appleStoreSettings, type AppleStoreSettings } from '../apple/appleStore'
import type { AppleStoreApi } from '../apple/appleStoreApi'
import { decideEntitlement } from '../entitlement/decide'
import { decisionInputOf, refreshClock } from '../entitlement/entitlement'
import type { Env } from '../env'
import { clockedOver90Days, dueForRecheck, peoplePage, PEOPLE_PAGE, subscriptionsOf, SWEPT } from './sweepReads'
import { bareLine, safeLine } from './sweepLine'
import { counted, nightsAfter, nightsBefore, TOO_MANY_DUE, type Nights } from './sweepNights'
import { askApple, decideSafely, isOver, type Due, type PersonDeps } from './sweepPerson'
import { kindOf, record, summary, writeSweepReport, type SweepReport } from './sweepReport'

/** Without a setting, the most people one run removes; with more due it removes none. */
export const DEFAULT_MAX_REMOVALS = 20
/** The most subscriptions one run asks Apple about before the removals, oldest check first. */
export const MAX_RECHECKS = 100
/** The most people the clock step looks at in one run. */
export const MAX_CLOCK_PEOPLE = 50 * PEOPLE_PAGE
/**
 * The most clocks one run writes, about three queries each. With the other limits it keeps a run to about 4,000 D1
 * queries, under the 10,000 one Worker invocation may make (docs/SUBSCRIPTIONS.md, "The daily sweep"), which the backup
 * before it shares. The rest are written the next night.
 */
export const MAX_CLOCK_WRITES = 1_000
/** On a night with more due than the limit, how many are listed with their counts (two queries each); the rest without. */
export const MAX_COUNTED_WAITING = 100

export interface SweepDeps {
  env: Env
  /** Apple, or null when the store's settings are missing: then nobody with a Production subscription is removed. */
  apple: AppleStoreApi | null
  /** Read at each step: the moment a person is read is the moment their removal is checked against. */
  clock: () => Date
  /** Whether tonight's backup is whole. A removal is undone only from it. */
  backupWhole: boolean
  /** Tests only: stands in for the query's exclusion of free, carried-over and review rows being lost. */
  swept?: string
}

export function removalOn(env: Pick<Env, 'REMOVE_UNENTITLED'>): boolean {
  return (env.REMOVE_UNENTITLED ?? '').trim() === '1'
}

/**
 * `SWEEP_MAX_REMOVALS`: unset is the default, and 0 removes nobody. Anything but a whole number is null, which fails the
 * removals step: a mistyped limit must neither remove more than meant nor quietly stop removals with the run green.
 */
export function maxRemovals(env: Pick<Env, 'SWEEP_MAX_REMOVALS'>): number | null {
  const text = (env.SWEEP_MAX_REMOVALS ?? '').trim()
  if (text === '') return DEFAULT_MAX_REMOVALS
  const n = Number(text)
  return /^\d+$/.test(text) && Number.isSafeInteger(n) ? n : null
}

/** The daily Worker's step: builds the real Apple client (a scheduled run has no request, so never the fake). */
export async function sweepEntitlements(
  env: Env,
  backupWhole: boolean,
  clock: () => Date = () => new Date(),
): Promise<string> {
  const apple = await appleStoreApi(env, null)
  const report = await runSweep({ env, apple, clock, backupWhole })
  const line = summary(report)
  // Nobody is told of a night's errors but by the cron run failing, so a person left undecided fails it.
  if (report.people.some((p) => p.error !== undefined)) throw new Error(line)
  return line
}

export async function runSweep(deps: SweepDeps): Promise<SweepReport> {
  const { env } = deps
  const started = deps.clock()
  const swept = deps.swept ?? SWEPT
  const report: SweepReport = {
    date: started.toISOString().slice(0, 10),
    ranAt: started.toISOString(),
    removing: removalOn(env),
    maxRemovals: maxRemovals(env),
    stopped: null,
    failed: null,
    rechecks: { due: 0, stored: 0, failed: 0, notTheirs: 0 },
    clocks: { looked: 0, set: 0, cleared: 0, unfinished: false },
    people: [],
    unanswered: {},
  }
  const person: PersonDeps = {
    env,
    apple: deps.apple,
    settings: sweepSettings(env),
    clock: deps.clock,
    removing: report.removing,
    backupWhole: deps.backupWhole,
  }
  const before = await nightsBefore(env.BACKUPS, report.date)
  let step = 'asking Apple again'
  try {
    await recheckDue(person, report, swept)
    step = 'the clocks'
    await keepClocks(person, report, swept)
    step = 'the removals'
    await decideRemovals(person, report, swept, before)
  } catch (error) {
    // Each person's errors are caught where they are decided, so this is a step's own read failing.
    const removed = report.people.filter((p) => p.outcome === 'removed').map((p) => p.person)
    report.failed =
      `${step} failed (${kindOf(error)}): nobody after it was decided; ` +
      `removed before it: ${removed.length > 0 ? removed.join(', ') : 'nobody'}`
    // Logged before the report is stored, so the step is named even when storing it fails too and its error wins.
    console.error(`sweep: ${report.failed}`)
    throw error
  } finally {
    report.unanswered = nightsAfter(report, before)
    await writeSweepReport(env.BACKUPS, report)
  }
  return report
}

/** The store's settings for asking Apple about a stored Production row: the sandbox is never asked here. */
export function sweepSettings(env: Env): AppleStoreSettings | null {
  const settings = appleStoreSettings(env)
  return settings && { ...settings, acceptSandbox: false }
}

async function recheckDue(
  deps: PersonDeps,
  report: SweepReport,
  swept: string,
): Promise<void> {
  const { apple, settings } = deps
  if (apple === null || settings === null) return
  const due = await dueForRecheck(deps.env.DB, deps.clock(), MAX_RECHECKS, swept)
  report.rechecks.due = due.length
  for (const row of due) {
    const asked = await askApple(deps, apple, settings, row)
    if (asked === 'stored') report.rechecks.stored += 1
    else if (asked === 'not-theirs') report.rechecks.notTheirs += 1
    else report.rechecks.failed += 1
  }
}

/**
 * Everybody's clock made true to their entitlement as it is stored: set when they have none and it is empty, cleared
 * when they have access. Only the people whose clock disagrees are written, each through `refreshClock`, which reads
 * them again first.
 */
async function keepClocks(
  deps: PersonDeps,
  report: SweepReport,
  swept: string,
): Promise<void> {
  const { DB: db } = deps.env
  let after = 0
  while (report.clocks.looked < MAX_CLOCK_PEOPLE) {
    const people = await peoplePage(db, after, swept)
    if (people.length === 0) return
    const rows = await subscriptionsOf(
      db,
      people.map(({ id }) => id),
    )
    for (const user of people) {
      const { entitled } = decideEntitlement(decisionInputOf(user, rows.get(user.id) ?? []), deps.clock())
      if (entitled === (user.notEntitledSince === null)) continue
      if (report.clocks.set + report.clocks.cleared >= MAX_CLOCK_WRITES) {
        report.clocks.unfinished = true
        return
      }
      await refreshClock(db, user.id, deps.clock())
      if (entitled) report.clocks.cleared += 1
      else report.clocks.set += 1
    }
    report.clocks.looked += people.length
    after = people[people.length - 1]?.id ?? after
  }
  report.clocks.unfinished = (await peoplePage(db, after, swept)).length > 0
}

async function decideRemovals(
  deps: PersonDeps,
  report: SweepReport,
  swept: string,
  before: Nights,
): Promise<void> {
  if (report.maxRemovals === null) {
    const text = JSON.stringify(deps.env.SWEEP_MAX_REMOVALS).slice(0, 24)
    throw new Error(`SWEEP_MAX_REMOVALS is ${text}, not a whole number of zero or more`)
  }
  const due = await dueNow(deps, swept)
  if (due.length > report.maxRemovals) {
    report.stopped = `${due.length} people are due, more than ${report.maxRemovals}: nobody was removed or asked about`
    for (const [i, person] of due.entries()) {
      const line = i < MAX_COUNTED_WAITING ? safeLine : bareLine
      record(report, await line(deps, person, 'waiting', TOO_MANY_DUE))
    }
    return
  }
  if (report.removing && !deps.backupWhole) report.stopped = 'tonight’s backup is not whole: nobody was removed'
  for (const person of due) record(report, counted(await decideSafely(deps, person), before))
}

/** Everyone whose removal date has passed, by the decision, not the column. */
async function dueNow(
  deps: PersonDeps,
  swept: string,
): Promise<Due[]> {
  const { DB: db } = deps.env
  const now = deps.clock()
  const people = await clockedOver90Days(db, now, swept)
  const rows = await subscriptionsOf(
    db,
    people.map(({ id }) => id),
  )
  return people.flatMap((user) => {
    const entitlement = decideEntitlement(decisionInputOf(user, rows.get(user.id) ?? []), now)
    return isOver(entitlement, now) ? [{ user, entitlement }] : []
  })
}
