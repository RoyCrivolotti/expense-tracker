import { firstSignIn, requireProof } from '#functions/_shared/auth/proof.ts'
import { sessionCaller } from '#functions/_shared/auth/resolveIdentity.ts'
import { refuseToAddSignIn } from '#functions/_shared/auth/startedGuard.ts'
import {
  MAX_START_BYTES,
  countedByPerson,
  rateKeyToStart,
  readStart,
  sendToProvider,
} from '#functions/_shared/auth/startTrip.ts'
import type { NewFlow } from '#functions/_shared/auth/signInFlows.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, readJson } from '#functions/_shared/http.ts'

/**
 * `POST /api/account/sign-ins/start {provider, purpose, challenge, surface}`: starts a trip to the provider from a live
 * session, to confirm it is the person (`prove`) or to add a sign-in (`link`), and answers the address to send them to.
 * A signed-in route: whose trip it is comes from the session the middleware read, and is written on the trip's row.
 *
 * A confirmation starts only with the provider of the person's first sign-in, since no other can pass; which account
 * they then choose is checked when they come back. Adding a sign-in starts only on a proof, which it leaves in place for
 * the finish to use, and only once the ledger is started. A refused start writes nothing.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env, data } = context
  const { userId, sessionHash } = sessionCaller(data.identity)
  const { start, fields } = readStart(await readJson<unknown>(request, MAX_START_BYTES), ['purpose'])
  const { purpose } = fields
  if (purpose !== 'prove' && purpose !== 'link') throw new HttpError(400, 'Unknown purpose')
  const key = rateKeyToStart(env, start)
  const now = new Date()
  if (purpose === 'link') {
    refuseToAddSignIn(data.identity)
    await requireProof(env.DB, sessionHash, now)
  } else if ((await firstSignIn(env.DB, userId))?.provider !== start.provider) {
    throw new HttpError(409, 'Use the sign-in this account was made with', {}, 'not_first_sign_in')
  }
  const flow: NewFlow = { ...start, from: { mode: purpose, userId, sessionHash } }
  return sendToProvider(request, env, await countedByPerson(userId, key), flow, now)
}
