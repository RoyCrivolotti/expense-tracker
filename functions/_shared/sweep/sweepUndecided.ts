/**
 * The line of a person whose decision an error stopped. They are reported as kept unless the sweep's own removal batch
 * was sent and they are gone: gone without it, they removed themselves, or somebody else did, while being decided, and
 * the report must never say the sweep removed somebody it did not.
 */
import { safeLine } from './sweepLine'
import type { Due, PersonDeps } from './sweepPerson'
import { personById } from './sweepReads'
import { kindOf, type PersonLine } from './sweepReport'

/** An error after the removal's batch was sent: only then can the sweep be what removed them. */
export class AfterRemovalBatch extends Error {
  readonly inner: unknown

  constructor(inner: unknown) {
    super('an error after the removal batch')
    this.inner = inner
  }
}

export async function undecidedLine(
  deps: PersonDeps,
  due: Due,
  thrown: unknown,
): Promise<PersonLine> {
  const sent = thrown instanceof AfterRemovalBatch
  const error = sent ? thrown.inner : thrown
  console.error(`sweep: person ${due.user.id} could not be decided`, error)
  const gone = await personById(deps.env.DB, due.user.id).then(
    (p) => p === null,
    () => null,
  )
  const line = await safeLine(deps, due, gone === true && sent ? 'removed' : 'kept', whyUndecided(gone, sent))
  return { ...line, error: kindOf(error) }
}

function whyUndecided(
  gone: boolean | null,
  sent: boolean,
): string {
  if (gone === null) return 'not decided: an error stopped it, and whether they are still here could not be read'
  if (!gone) return 'not decided: an error stopped it'
  return sent
    ? 'they are gone, though their removal ended in an error'
    : 'removed another way while an error stopped it'
}
