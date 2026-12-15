import { MAX_HANDOVER_BYTES, readHandover, spendHandover } from '#functions/_shared/auth/handover.ts'
import { requireProof, stampProof } from '#functions/_shared/auth/proof.ts'
import { sessionCaller } from '#functions/_shared/auth/resolveIdentity.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

function startAgain(
  userId: number,
  check: string,
): HttpError {
  // eslint-disable-next-line no-console
  console.log({ event: 'confirm-finish', outcome: 'refused', check, user: userId })
  return new HttpError(409, 'That confirmation can no longer be used. Start again.', {}, 'start_again')
}

/**
 * `POST /api/account/sign-ins/finish {handover, verifier}`: ends a trip `start` began. A signed-in route: the middleware
 * has read the session, so one ended meanwhile never gets here. The hand-over is spent by the statement that reads it,
 * and counts only from the session that started the trip. A confirmation stamps that session with a proof; it makes no
 * session and attaches nothing.
 *
 * A trip to add a sign-in is refused: nothing here can attach one. Its proof is asked for again all the same, because the
 * one it started on may have run out or been used during the trip.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env, data } = context
  const { userId, sessionHash } = sessionCaller(data.identity)
  const asked = readHandover(await readJson<unknown>(request, MAX_HANDOVER_BYTES))
  const now = new Date()
  const spent = await spendHandover(env.DB, asked, ['prove', 'link'], now)
  if (!spent.ok) throw startAgain(userId, spent.check)
  const { mode, provider, provedSubject } = spent.handedOver
  if (spent.handedOver.sessionHash !== sessionHash) throw startAgain(userId, 'session')
  if (mode === 'link') {
    await requireProof(env.DB, sessionHash, now)
    throw new HttpError(501, 'Adding a sign-in is not available yet', {}, 'not_available')
  }
  const signIn = { provider, subject: provedSubject ?? '' }
  if (!(await stampProof(env.DB, sessionHash, signIn, now))) throw startAgain(userId, 'first')
  // eslint-disable-next-line no-console
  console.log({ event: 'confirm-finish', outcome: 'proved', user: userId })
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
