import { noticeSplit } from '#src/domain/capture/noticePage.ts'
import type { CaptureRepository } from '#src/domain/ports/captureRepository.ts'
import type { OpenSummary } from '#src/domain/ports/captureRecommendations.ts'
import type { SummaryPerson } from '#src/domain/ports/pushRepository.ts'
import type { CaptureEnv } from './env'
import { deliver, vapidKeysOf } from './notify'
import type { Attempt, SendDeps } from './notify'
import { paymentFacts } from './notices'
import type { OpenNotices, ReadNotices } from './notices'
import { consolePushLogger } from './pushLog'
import type { PushLogLine, PushLogger } from './pushLog'
import { summaryState } from './summaryDue'

export interface SummaryDeps extends SendDeps {
  captures: Pick<CaptureRepository, 'summarizeOpen'>
  /** How the open payments split into ready and needing a look. Without it, the count and the total alone. */
  notices?: ReadNotices
  log?: PushLogger
}

/** One summary of what is waiting: `Topic` is fixed so a phone that was off gets the latest one only. */
const SUMMARY_TOPIC = 'review-summary'

/**
 * What the notices add to a summary: for one open payment, that payment as a push of its own would show it; for
 * several, how many are ready and how many need a look, the money each way, and the one that needs a look when exactly
 * one does. Nothing without them.
 */
function splitOf(open: OpenNotices | null): Record<string, unknown> {
  if (!open) return {}
  const [first] = open.notices
  if (open.notices.length === 1 && first) return { only: paymentFacts(first) }
  const { onlyLook, ...split } = noticeSplit(open.notices)
  return { ...split, ...(onlyLook ? { lookOne: paymentFacts(onlyLook) } : {}) }
}

/**
 * What the service worker in `src/sw/push.ts` reads. One open payment opens its own form, several open the list. The
 * count and the total stay as they were for a service worker that reads nothing else.
 */
export function summaryPayload(
  summary: OpenSummary,
  open: OpenNotices | null = null,
): string {
  return JSON.stringify({
    v: 1,
    kind: 'summary',
    url: summary.onlyId ? `/?review=${summary.onlyId}` : '/',
    count: summary.count,
    ...(summary.totalCents !== null && summary.currency
      ? { totalCents: summary.totalCents, currency: summary.currency }
      : {}),
    ...splitOf(open),
    // The badge, which leaves out a payment announced for a day still to come; the summary itself names every one.
    open: summary.due,
  })
}

/**
 * The open payments as the list shows them, when every one was read and they agree with the count just read. Null when
 * they cannot be worked out, more are open than a page holds, or a payment was decided between the two reads: the
 * summary then says the count and the total, as it always did.
 */
export async function noticesOf(
  owner: string,
  summary: OpenSummary,
  notices: ReadNotices | undefined,
): Promise<OpenNotices | null> {
  if (!notices) return null
  try {
    const open = await notices(owner)
    return open.complete && open.notices.length === summary.count ? open : null
  } catch {
    return null
  }
}

/**
 * The summary's payload with the split when it can be worked out, else with the count and the total alone. It is built
 * after the evening is claimed, so nothing here may throw: a split that fails must not cost the person their summary.
 */
export async function summaryBody(
  owner: string,
  summary: OpenSummary,
  notices: ReadNotices | undefined,
): Promise<string> {
  try {
    return summaryPayload(summary, await noticesOf(owner, summary, notices))
  } catch {
    return summaryPayload(summary)
  }
}

/**
 * The hourly cron's work: sends the daily and weekly summaries that have come due. Never throws, and a failure for one
 * person or device never stops the others. A person with nothing waiting or no device is skipped without being marked,
 * so a payment that arrives later in the evening still gets its summary. The mark is made before the send, by a single
 * compare-and-set, so two runs cannot both send; a send that then fails is not retried, as for a payment.
 */
export async function runSummaries(
  env: CaptureEnv,
  deps: SummaryDeps,
): Promise<void> {
  const log = deps.log ?? consolePushLogger
  const started = Date.now()
  const line = (
    attempt: Attempt,
    devices: number,
  ): void => log({ event: 'push', ...attempt, devices, ms: Date.now() - started })
  const skipped = (
    reason: PushLogLine['reason'],
    devices = 0,
  ): void => line({ outcome: 'skipped', reason, status: 0 }, devices)
  try {
    const keys = vapidKeysOf(env)
    if (!keys) return skipped('not-configured')
    const now = deps.now()
    for (const person of await deps.push.listSummaryPeople()) {
      try {
        await summarize(person, now, keys, deps, line, skipped)
      } catch {
        line({ outcome: 'failed', reason: 'exception', status: 0 }, 0)
      }
    }
  } catch {
    line({ outcome: 'failed', reason: 'exception', status: 0 }, 0)
  }
}

async function summarize(
  person: SummaryPerson,
  now: Date,
  keys: NonNullable<ReturnType<typeof vapidKeysOf>>,
  deps: SummaryDeps,
  line: (
    attempt: Attempt,
    devices: number,
  ) => void,
  skipped: (
    reason: PushLogLine['reason'],
    devices?: number,
  ) => void,
): Promise<void> {
  const state = summaryState(person, now)
  if (state === 'invalid-zone') return skipped('invalid-zone')
  if (state !== 'due') return
  const summary = await deps.captures.summarizeOpen(person.owner, now)
  if (summary.count === 0) return skipped('nothing-waiting')
  const targets = await deps.push.listTargets(person.owner, now.toISOString())
  if (targets.length === 0) return skipped('no-devices')
  if (!(await deps.push.claimSummary(person.owner, person.lastSummaryAt, now.toISOString()))) {
    return skipped('already-sent', targets.length)
  }
  const body = await summaryBody(person.owner, summary, deps.notices)
  await deliver(person.owner, targets, body, SUMMARY_TOPIC, keys, deps, line)
}
