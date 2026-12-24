/**
 * The only code that removes a person: their ledger, their sign-ins, their subscription and their `users` row. Nothing
 * brings them back but a backup, so every rule about who may be removed is in here and not in the callers, and
 * `scripts/oneRemover.test.ts` fails if another file deletes a person, a sign-in or an owner's whole ledger.
 *
 * In order: the rules are checked and the photos' keys read, since the rows that name them are about to go; one batch
 * removes everything or nothing; the photos go last, so a batch that fails leaves the person whole. Whether it failed is
 * asked of the database: a batch can be committed and its reply lost, and then the photos are still to be deleted.
 *
 * `removeUser` builds the batch and the caller runs it (`RunBatch`), so that a route can put it inside `changeWithProof`.
 *
 * Another way of removing somebody is a new member of `RemovalWay` with its line in `RULES`. What else it depends on
 * (a count somebody was shown, a date a job read) goes into the batch's guard, beside the conditions in `guardFor`.
 */
import { isCarriedOver, ownerOf, userKeyOf, type User } from '#src/domain/users.ts'
import { isOwnerEmail, ownerEmail } from '../access/accessAuthorizer'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { guardSql, isGuardFailure } from '../batchGuard'
import { MAY_STILL_CHARGE, stillRenewing } from '../entitlement/subscriptionRepository'
import type { Env } from '../env'
import { HttpError } from '../http'
import { receiptStore } from '../receiptStoreFactory'
import { NoteKeyRefused, noteKey, noteStatements, sameSignInsSql, signInsOf } from './freeMonthNotes'
import { LEDGER_TABLES, NUMBERED_TABLES } from './personTables'
import { RemovalRefused } from './removalRefused'
import { deletePhotos, photosOf, photosStay } from './removedPhotos'
import { scheduledGuard, scheduledRules, type SweepRead } from './scheduledRemoval'
import { endSessionsOfRemovedPerson } from './sessions'

export type RemovalWay =
  /** The person deletes their own account. The caller has proof that it is them (`changeWithProof`). */
  | { way: 'asked' }
  /** The operator removes them. Each flag lets one refusal pass, for a caller that has said what it means. */
  | { way: 'operator'; evenIfRenewing?: boolean; evenIfPhotosStay?: boolean }
  /** The daily sweep, 90 days after their access ended (`sweep/entitlementSweep.ts`). Nobody asked for it. */
  | { way: 'schedule'; read: SweepRead }

/** Whom each way may remove. */
const RULES: Record<RemovalWay['way'], { carriedOver: boolean; renewing: boolean }> = {
  // Apple's charges go on either way. The person is told so before they confirm, and it is theirs to decide.
  asked: { carriedOver: false, renewing: true },
  operator: { carriedOver: true, renewing: false },
  schedule: { carriedOver: false, renewing: false },
}

/** Runs the statements as one transaction, and rejects if it failed, with nothing written. */
export type RunBatch = (statements: D1PreparedStatement[]) => Promise<unknown>

export interface Removed {
  /**
   * How many photos may still be in the bucket, or null when it could not be listed to find out: only 0 is a clean
   * removal. The person is gone all the same.
   */
  photosLeft: number | null
  /** What `run` rejected with, when the person is gone in spite of it: the batch was committed and its reply lost. */
  failure?: Error
}

/** Throws `RemovalRefused`, or whatever `run` threw, with the person still there (or removed by another call: `gone`). */
export async function removeUser(
  env: Env,
  userId: number,
  how: RemovalWay,
  run: RunBatch,
): Promise<Removed> {
  const user = await removable(env, userId, how)
  const owner = ownerOf(user)
  const photos = await photosOf(env, owner)
  if (photos.length > 0 && !receiptStore(env) && !(how.way === 'operator' && how.evenIfPhotosStay)) {
    throw new RemovalRefused(userId, 'no-photo-store')
  }
  const who = `person ${userId}`
  // A person who is gone cannot ask again. If the Worker is cut off after the batch, this is all that says whose photos
  // stayed. The operator can ask again, and that finds them.
  if (how.way === 'asked' && photos.length > 0) console.warn(`removal: ${who} has ${photos.length} receipt object(s)`)
  const month = await freeMonthNotes(env, user)
  const failure = await failureOf(run, [
    guardFor(env.DB, userId, how),
    month.guard,
    endSessionsOfRemovedPerson(env.DB, userId, 'removed'),
    ...ledgerStatements(env.DB, owner),
    ...month.notes,
    ...accountStatements(env.DB, userId),
  ])
  if (!(await isGone(env, userId, how, failure))) {
    return { photosLeft: photosStay(who, photos.length || null, 'the database did not say whether they are gone') }
  }
  const photosLeft = await deletePhotos(env, owner, who, photos)
  if (failure && isGuardFailure(failure)) throw new RemovalRefused(userId, 'gone')
  return failure ? { photosLeft, failure } : { photosLeft }
}

/** Runs the batch and answers what it was rejected with. */
async function failureOf(
  run: RunBatch,
  statements: D1PreparedStatement[],
): Promise<Error | null> {
  try {
    await run(statements)
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * Whether the person is gone, read after the batch whatever became of it. Throws why when they are still there. False
 * when the batch went through and this read failed: an error would then say that nobody had been removed.
 */
async function isGone(
  env: Env,
  userId: number,
  how: RemovalWay,
  failure: Error | null,
): Promise<boolean> {
  let left: User | null
  try {
    left = await createD1UserRepository(env).findUser(userId)
  } catch {
    if (failure) throw failure
    return false
  }
  if (left === null) return true
  if (!failure) throw new Error(`person ${userId} is still there after the batch that removes them`)
  // Something changed after the rules were checked: they now say what. If they still pass, the failure is another's.
  if (isGuardFailure(failure)) await removable(env, userId, how)
  throw failure
}

/**
 * The revoke and the Expenses untick at the address Cloudflare Access guards, which know a person by email. Most of
 * those ledgers were carried over and have a `users` row, so the operator's way removes them. One approved there since
 * has none, so no sign-in and no subscription either, and only a ledger to delete. Asking twice, or twice at once,
 * finishes the job, photos included, and never fails for it: nothing else would ever delete what a failed call left.
 */
export async function removeAtOldAddress(
  env: Env,
  email: string,
): Promise<void> {
  const owner = email.trim().toLowerCase()
  if (!owner) return
  // `u7` is the key of somebody who signed up through the app, whose ledger an address must never reach.
  if ('id' in userKeyOf(owner)) throw new Error('not an address')
  // Both callers refuse this first, with an answer of their own. It is asked here as well as in `removable`, for an
  // operator without a `users` row. With no operator set nobody is removed.
  if (owner === ownerEmail(env)) throw new Error('the operator is never removed')
  const run: RunBatch = (statements) => env.DB.batch(statements)
  const user = await createD1UserRepository(env).findByOwner(owner)
  if (user) {
    try {
      const { failure } = await removeUser(env, user.id, { way: 'operator', evenIfPhotosStay: true }, run)
      // This address has always answered a lost reply with an error. They are gone, and asking again says so.
      if (failure) throw failure
      return
    } catch (error) {
      if (!(error instanceof RemovalRefused)) throw error
      if (error.why === 'renewing') throw stillPaying()
      if (error.why !== 'gone') throw error
    }
  }
  await purgeLedger(env, owner, run)
}

const stillPaying = () =>
  new HttpError(
    409,
    'Access ended, nothing deleted: their App Store subscription still renews. To remove them: npm run auth:remove-user',
    {},
    'subscription_renews',
  )

/** Deletes a ledger nobody's `users` row names. Never exported: for anyone who has a row it would skip every rule. */
async function purgeLedger(
  env: Env,
  owner: string,
  run: RunBatch,
): Promise<void> {
  const photos = await photosOf(env, owner)
  await run(ledgerStatements(env.DB, owner))
  await deletePhotos(env, owner, owner, photos)
}

const mayBeRenewing = (how: RemovalWay) =>
  RULES[how.way].renewing || (how.way === 'operator' && how.evenIfRenewing === true)

/** The person, if the rules let `how` remove them. */
async function removable(
  env: Env,
  userId: number,
  how: RemovalWay,
): Promise<User> {
  const user = await createD1UserRepository(env).findUser(userId)
  if (!user) throw new RemovalRefused(userId, 'gone')
  if (isCarriedOver(user) && !RULES[how.way].carriedOver) throw new RemovalRefused(userId, 'carried-over')
  if (isCarriedOver(user) && !env.OWNER_EMAIL?.trim()) throw new RemovalRefused(userId, 'operator-unknown')
  if (isOwnerEmail(env, ownerOf(user))) throw new RemovalRefused(userId, 'operator')
  const renewing = mayBeRenewing(how) ? [] : await stillRenewing(env.DB, userId)
  if (renewing.length > 0) throw new RemovalRefused(userId, 'renewing', renewing)
  if (how.way === 'schedule') await scheduledRules(env, user, how.read)
  return user
}

/**
 * The first statement of the batch: it undoes the batch when a rule that could have changed since `removable` no longer
 * holds. Whether a ledger is carried over cannot change, so that is not asked again.
 */
function guardFor(
  db: D1Database,
  userId: number,
  how: RemovalWay,
): D1PreparedStatement {
  if (how.way === 'schedule') return scheduledGuard(db, userId, how.read)
  const exists = 'EXISTS (SELECT 1 FROM users WHERE id = ?)'
  if (mayBeRenewing(how)) return db.prepare(guardSql(exists)).bind(userId)
  const nothingRenews = `NOT EXISTS (SELECT 1 FROM apple_subscriptions WHERE user_id = ? AND ${MAY_STILL_CHARGE})`
  return db.prepare(guardSql(`${exists} AND ${nothingRenews}`)).bind(userId, userId)
}

/**
 * What the batch keeps of the person's free month: a note per sign-in (`freeMonthNotes.ts`), so that a removal by any way
 * gives nobody a second month. With no month begun there is nothing to note, and the guard undoes the batch if one
 * begins before it runs; with one, the guard undoes it if a sign-in was added or taken meanwhile, which would leave a
 * sign-in without its note. Refused with nothing read further when a note is due and the key cannot be used.
 */
async function freeMonthNotes(
  env: Env,
  user: User,
): Promise<{ guard: D1PreparedStatement; notes: D1PreparedStatement[] }> {
  const db = env.DB
  if (user.freeMonthBeganAt === null) {
    const unbegun = 'NOT EXISTS (SELECT 1 FROM users WHERE id = ? AND free_month_began_at IS NOT NULL)'
    return { guard: db.prepare(guardSql(unbegun)).bind(user.id), notes: [] }
  }
  let key: string
  try {
    key = await noteKey(env, 'record')
  } catch (error) {
    if (!(error instanceof NoteKeyRefused)) throw error
    const wrong = error.why === 'wrong' || error.why === 'unrecorded'
    throw new RemovalRefused(user.id, wrong ? 'wrong-note-key' : 'no-note-key')
  }
  const signIns = await signInsOf(db, user.id)
  const same = sameSignInsSql(user.id, signIns)
  return {
    guard: db.prepare(guardSql(same.sql)).bind(...same.params),
    notes: await noteStatements(db, key, user.id, signIns, new Date()),
  }
}

function ledgerStatements(
  db: D1Database,
  owner: string,
): D1PreparedStatement[] {
  return [
    ...LEDGER_TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE owner = ?`).bind(owner)),
    db.prepare('DELETE FROM access_requests WHERE email = ?').bind(owner),
  ]
}

/**
 * What is stored under the person's number. Their sessions have let go of them by now, and the sign-ins go before the
 * person: the foreign keys refuse any other order. The subscription rows go too, so Keel keeps no number of theirs:
 * whoever claims the purchase next has Apple asked about it again.
 */
function accountStatements(
  db: D1Database,
  userId: number,
): D1PreparedStatement[] {
  return [
    ...NUMBERED_TABLES.map(({ table, column, holds }) =>
      db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(holds(userId)),
    ),
    db.prepare('DELETE FROM user_identities WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ]
}
