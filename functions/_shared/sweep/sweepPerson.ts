/**
 * One person whose removal date has passed: asked about again, and removed only when every check says so. It stops at
 * the first doubt and says which in the report:
 *
 * - Apple is asked again about each of their Production subscriptions; any failure, `not_found` included, keeps them.
 *   So does an answer about a purchase another sign-in made (`recheckWithApple`'s `left-for-buyer`), which is how a
 *   person who pays under another sign-in's tag looks while their own row stays in billing retry.
 *   Each of those rows must then hold an answer stored tonight, which keeps them on its own when the outcome is misread.
 * - A subscription Apple may still charge for keeps them, whatever the decision says.
 * - A tag with no subscription holds them: a tag is made when they tap Subscribe, and a purchase that was never claimed
 *   cannot be found again from it. Apple answers by transaction, never by tag. A lapsed subscriber who paid again from
 *   another Apple account is not seen by this, which is why removal stays off (docs/SUBSCRIPTIONS.md).
 * - With `REMOVE_UNENTITLED` unset, or on a night whose backup is not whole, nobody is removed.
 *
 * An error with one person leaves them kept, and everyone after them is still decided (`decideSafely`).
 *
 * The removal is `removeUser`'s `schedule` way, which asks the rules again and undoes its batch if anything read here
 * changed.
 */
import { ownerOf, type User } from '#src/domain/users.ts'
import { signInsOf } from '../auth/freeMonthNotes'
import type { AppleStoreSettings } from '../apple/appleStore'
import { AppleApiError, type AppleStoreApi } from '../apple/appleStoreApi'
import { readyToTellApple, type TellApple } from '../auth/appleGoodbye'
import { RemovalRefused } from '../auth/removalRefused'
import { removeUser } from '../auth/removeUser'
import type { SweepRead } from '../auth/scheduledRemoval'
import { isGuardFailure } from '../batchGuard'
import { decideEntitlement } from '../entitlement/decide'
import { decisionInputOf, refreshClock, type Entitlement } from '../entitlement/entitlement'
import { stillRenewing } from '../entitlement/subscriptionRepository'
import { NotThisPersonsSubscription } from '../entitlement/writeAppleAnswer'
import type { Env } from '../env'
import { HttpError } from '../http'
import { storedTimeMs } from '../storedTime'
import { recheckWithApple } from '../store/recheck'
import { lineOf, safeLine } from './sweepLine'
import { countsOf, notAnsweredSince, personById, subscriptionsOf } from './sweepReads'
import { kindOf, logRemoving, type PersonLine } from './sweepReport'

/** What deciding about one person takes. */
export interface PersonDeps {
  env: Env
  apple: AppleStoreApi | null
  settings: AppleStoreSettings | null
  clock: () => Date
  removing: boolean
  backupWhole: boolean
}

/** A person due for removal, as read. */
export interface Due {
  user: User
  entitlement: Entitlement
}

interface Read extends Due {
  /** Null when their clock is empty: then nothing is due until the clock step has set it. */
  sweepRead: SweepRead | null
}

type Asked = 'stored' | 'not-theirs' | 'not-held' | 'failed'

/** One Production row asked of Apple and stored through the one module that stores Apple's answers. */
export async function askApple(
  deps: Pick<PersonDeps, 'env' | 'clock'>,
  apple: AppleStoreApi,
  settings: AppleStoreSettings,
  row: { originalTransactionId: string; holder: number },
): Promise<Asked> {
  try {
    const held = {
      originalTransactionId: row.originalTransactionId,
      environment: 'Production' as const,
      holder: row.holder,
    }
    const { outcome } = await recheckWithApple(deps.env.DB, apple, held, settings, deps.clock())
    if (outcome === 'not-held') return 'not-held'
    return outcome === 'stored' || outcome === 'already-newer' ? 'stored' : 'not-theirs'
  } catch (error) {
    if (error instanceof AppleApiError) return 'failed'
    if (error instanceof NotThisPersonsSubscription) return 'not-theirs'
    throw error
  }
}

/** Whether their 90 days are over at `at`. */
export function isOver(
  { entitled, removeAfter }: Entitlement,
  at: Date,
): boolean {
  return !entitled && removeAfter !== null && storedTimeMs(removeAfter) <= at.getTime()
}

/**
 * `decideOne`, with any error caught here, so that one person's error leaves everyone after them decided. They are
 * reported as kept unless they are gone, which only an error after a committed batch leaves.
 */
export async function decideSafely(
  deps: PersonDeps,
  due: Due,
): Promise<PersonLine> {
  try {
    return await decideOne(deps, due)
  } catch (error) {
    console.error(`sweep: person ${due.user.id} could not be decided`, error)
    const error_ = kindOf(error)
    const gone = await personById(deps.env.DB, due.user.id).then(
      (p) => p === null,
      () => null,
    )
    const why =
      gone === true
        ? 'they are gone, though their removal ended in an error'
        : `not decided: an error stopped it${gone === null ? ', and whether they are still here could not be read' : ''}`
    return { ...(await safeLine(deps, due, gone === true ? 'removed' : 'kept', why)), error: error_ }
  }
}

export async function decideOne(
  deps: PersonDeps,
  first: Due,
): Promise<PersonLine> {
  const kept = await askAppleAbout(deps, first)
  if (kept !== null) return lineOf(deps, first, 'kept', kept)
  const read = await readAgain(deps, first.user.id)
  if (read === null) return lineOf(deps, first, 'kept', 'they were removed by another way meanwhile')
  if (read.entitlement.entitled) {
    await refreshClock(deps.env.DB, read.user.id, deps.clock())
    return lineOf(deps, read, 'corrected', 'they have access again; their clock was cleared')
  }
  const { sweepRead } = read
  if (sweepRead === null || !isOver(read.entitlement, new Date(sweepRead.readAt))) {
    return lineOf(deps, read, 'kept', 'their removal date moved on')
  }
  return lastChecks(deps, { ...read, sweepRead })
}

/** Every Production subscription of theirs asked of Apple: why they are kept, or null when Apple's answers let them go. */
async function askAppleAbout(
  deps: PersonDeps,
  { user }: Due,
): Promise<string | null> {
  const rows = (await subscriptionsOf(deps.env.DB, [user.id])).get(user.id) ?? []
  const production = rows.filter((row) => row.environment === 'Production')
  if (production.length === 0) return null
  const { apple, settings } = deps
  if (apple === null || settings === null) return 'Apple is not set up, so their subscription could not be asked about'
  const askedAt = deps.clock()
  for (const { originalTransactionId } of production) {
    const asked = await askApple(deps, apple, settings, { originalTransactionId, holder: user.id })
    if (asked === 'failed') return 'Apple could not answer about their subscription'
    if (asked === 'not-held') return 'Apple’s answer did not hold their subscription'
    if (asked === 'not-theirs') return 'Apple’s answer is about a purchase made under another sign-in'
  }
  // Only an answer stored tonight is Apple's last word on them. This holds by itself whatever the outcomes above say: a
  // purchase left for another sign-in, with auto-renew off, is kept here and by nothing after it.
  if ((await notAnsweredSince(deps.env.DB, user.id, askedAt)) > 0)
    return 'Apple’s answer about them was not stored tonight'
  return null
}

async function lastChecks(
  deps: PersonDeps,
  read: Read & { sweepRead: SweepRead },
): Promise<PersonLine> {
  const id = read.user.id
  if ((await stillRenewing(deps.env.DB, id)).length > 0)
    return lineOf(deps, read, 'kept', 'Apple may still charge them')
  if (read.sweepRead.subscriptions === 0 && read.sweepRead.tags > 0) {
    return lineOf(
      deps,
      read,
      'held',
      'they opened the purchase sheet, and a purchase never claimed cannot be ruled out',
    )
  }
  let tellApple: TellApple
  try {
    tellApple = await readyToTellApple(deps.env, id)
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return lineOf(deps, read, 'kept', 'their Apple sign-in cannot be ended: Apple’s sign-in settings are missing')
  }
  if (!deps.removing) return lineOf(deps, read, 'would-remove', 'REMOVE_UNENTITLED is not set')
  if (!deps.backupWhole) return lineOf(deps, read, 'waiting', 'tonight’s backup is not whole')
  return remove(deps, read, tellApple)
}

/** The person as they are now, after the sweep's own questions to Apple: what the removal's guard holds still. */
async function readAgain(
  deps: PersonDeps,
  id: number,
): Promise<Read | null> {
  const { DB: db } = deps.env
  const readAt = deps.clock()
  const person = await personById(db, id)
  if (person === null) return null
  const rows = (await subscriptionsOf(db, [id])).get(id) ?? []
  const { tags } = await countsOf(db, person, ownerOf(person))
  const signIns = await signInsOf(db, id)
  const since = person.notEntitledSince
  return {
    user: person,
    entitlement: decideEntitlement(decisionInputOf(person, rows), readAt),
    sweepRead:
      since === null
        ? null
        : {
            readAt: readAt.toISOString(),
            notEntitledSince: since,
            freeMonthBeganAt: person.freeMonthBeganAt,
            subscriptions: rows.length,
            tags,
            signIns,
          },
  }
}

async function remove(
  deps: PersonDeps,
  read: Read & { sweepRead: SweepRead },
  tellApple: TellApple,
): Promise<PersonLine> {
  const { env } = deps
  const line = await lineOf(deps, read, 'removed', '90 days without access')
  logRemoving(line)
  try {
    const { photosLeft } = await removeUser(
      env,
      read.user.id,
      { way: 'schedule', read: read.sweepRead },
      (statements) => env.DB.batch(statements),
    )
    const appleTold = await tellApple()
    return { ...line, why: `${line.why}; photos left: ${photosLeft ?? 'unknown'}; Apple told: ${appleTold}` }
  } catch (error) {
    if (error instanceof RemovalRefused) return { ...line, outcome: 'kept', why: `refused: ${error.why}` }
    if (isGuardFailure(error)) return { ...line, outcome: 'kept', why: 'changed while deciding' }
    throw error
  }
}
