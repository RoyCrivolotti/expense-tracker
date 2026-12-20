import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { sessionCaller } from '#functions/_shared/auth/resolveIdentity.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readCappedText } from '#functions/_shared/http.ts'
import { TERMS_VERSION } from '#src/domain/terms.ts'

const MAX_BODY_BYTES = 256

/** Nothing in a body is read, so one that says something is refused: what is accepted is not the page's to say. */
async function assertSaysNothing(request: Request): Promise<void> {
  const text = (await readCappedText(request, MAX_BODY_BYTES)).trim()
  if (text !== '' && !/^\{\s*\}$/.test(text)) throw new HttpError(400, 'This request takes no fields')
}

/**
 * `POST /api/auth/welcome`: the person starts their ledger and accepts the terms by it. Writes when, and which version of
 * the terms, once: started again, from two tabs or after an answer that was lost, it is the same answer and the first date
 * and version stay. Nothing else is written, so the new ledger is as empty as before. A ledger carried over from the old
 * address has been started by definition and gets neither.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env, data } = context
  await assertSaysNothing(request)
  const { userId } = sessionCaller(data.identity)
  const outcome = data.identity?.started
    ? 'already'
    : await createD1UserRepository(env).startLedger(userId, new Date(), TERMS_VERSION)
  // Removed on another device between the middleware's read and this write.
  if (outcome === 'gone') throw new HttpError(401, 'Signed out', { 'WWW-Authenticate': 'Keel-Session-Ended' })
  // eslint-disable-next-line no-console
  if (outcome === 'started') console.log({ event: 'ledger-started', user: userId, terms: TERMS_VERSION })
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
