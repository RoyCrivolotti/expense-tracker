import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { NOT_SET_UP, readyToTellApple } from '#functions/_shared/auth/appleGoodbye.ts'
import { clearedDeviceMarkCookie } from '#functions/_shared/auth/deviceMark.ts'
import { leftToThem } from '#functions/_shared/auth/leftToThem.ts'
import { changeWithProof, requireProof } from '#functions/_shared/auth/proof.ts'
import { RemovalRefused } from '#functions/_shared/auth/removalRefused.ts'
import { isReviewPerson } from '#functions/_shared/auth/reviewChecks.ts'
import { removeUser } from '#functions/_shared/auth/removeUser.ts'
import { sessionCaller, signedOut } from '#functions/_shared/auth/resolveIdentity.ts'
import { clearedSessionCookie } from '#functions/_shared/auth/sessionCookie.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readCappedText } from '#functions/_shared/http.ts'
import { toHttpError } from '#functions/_shared/mapAppError.ts'

/** `GET /api/account`: what deleting the account would not stop, for the screen that asks whether to. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async ({ env, data }) => {
  const { userId } = sessionCaller(data.identity)
  return json(await leftToThem(env.DB, userId, data.owner))
}

/**
 * `DELETE /api/account`: deletes the caller's own account and everything in it, at once. A fresh proof from their first
 * sign-in is the only thing that stands before it, so it is asked for before anything else and used up by the batch that
 * deletes. It takes no body. Apple's reviewer is the one person who needs none, since they cannot give one
 * (`isReviewPerson`): their account is the made-up demo ledger, and the next review makes it again.
 *
 * Once they are gone nothing here is an error: what could not be finished is in the 200.
 */
export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async ({ request, env, data }) => {
  const { userId, sessionHash } = sessionCaller(data.identity)
  await refuseBody(request)
  let answer: Response
  try {
    const reviewer = await isReviewPerson(env.DB, userId)
    if (!reviewer) await requireProof(env.DB, sessionHash)
    const left = await leftToThem(env.DB, userId, data.owner)
    const tellApple = await readyToTellApple(env, userId)
    const { photosLeft, failure } = await removeUser(env, userId, { way: 'asked' }, (statements) =>
      reviewer ? env.DB.batch(statements) : changeWithProof(env.DB, sessionHash, new Date(), statements),
    )
    const appleTold = await tellApple()
    // eslint-disable-next-line no-console
    console.log({ event: 'account-delete', outcome: 'deleted', user: userId, photosLeft, appleTold })
    if (failure) console.warn(`account-delete: person ${userId} is gone, though this came back: ${failure.message}`)
    answer = json({ ok: true, ...left, photosLeft, appleTold })
  } catch (error) {
    throw await refusal(env, userId, error)
  }
  const { hostname } = new URL(request.url)
  answer.headers.append('Set-Cookie', clearedSessionCookie(hostname))
  answer.headers.append('Set-Cookie', clearedDeviceMarkCookie(hostname))
  return answer
}

/**
 * A body is refused rather than ignored, so that nobody can come to believe that one is read: nothing in it could ever
 * name another person or stand in for the proof. Refused before the proof is looked at, so the proof stays for the next try.
 */
async function refuseBody(request: Request): Promise<void> {
  const sent = await readCappedText(request, 0).catch(() => 'more')
  if (sent !== '') throw new HttpError(400, 'This takes no body', {}, 'body_not_allowed')
}

/**
 * What to answer when the deletion failed. The page tells the person that nothing was deleted, so that is asked of the
 * database first: another request may have deleted them meanwhile, and then this one answers as any later one does. A
 * refusal with a `code` means nothing was deleted; when even this cannot be read the answer has none.
 */
async function refusal(
  env: Env,
  userId: number,
  error: unknown,
): Promise<HttpError> {
  try {
    if ((await createD1UserRepository(env).findUser(userId)) === null) return signedOut('removed')
  } catch {
    return toHttpError(error)
  }
  const refused = asRefusal(error)
  // eslint-disable-next-line no-console
  console.log({ event: 'account-delete', outcome: 'refused', check: refused.code, user: userId })
  return refused
}

function asRefusal(error: unknown): HttpError {
  if (error instanceof HttpError && error.code !== undefined) return error
  if (error instanceof RemovalRefused) {
    if (error.why === 'carried-over') {
      return new HttpError(409, 'This account came from the old address and cannot be deleted here', {}, 'carried_over')
    }
    console.warn(`account-delete: ${error.message}`)
    return new HttpError(503, NOT_SET_UP, {}, 'not_set_up')
  }
  const { status, message } = toHttpError(error)
  return new HttpError(status, message, {}, 'nothing_deleted')
}
