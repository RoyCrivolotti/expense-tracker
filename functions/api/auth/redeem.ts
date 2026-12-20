import { answerWithSession } from '#functions/_shared/auth/answerWithSession.ts'
import { readHandover, spendHandover, type Spent } from '#functions/_shared/auth/handover.ts'
import { isSurface, signInSpent, type Surface } from '#functions/_shared/auth/sessions.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { readJson } from '#functions/_shared/http.ts'
import { takeNamedDevices } from '#functions/_shared/push/namedDevices.ts'

/** The hand-over, the verifier and the most push devices a page may name. */
const MAX_BODY_BYTES = 1024

type Checked =
  | { ok: true; userId: number; provider: string; surface: Surface }
  /** Which check the spent hand-over failed, for the log. */
  | { ok: false; check: Extract<Spent, { ok: false }>['check'] | 'person' | 'surface' }

/** Who the spent hand-over signs in. A link or a proof is finished at a signed-in route of its own. */
function signsIn(spent: Spent): Checked {
  if (!spent.ok) return spent
  const { userId, provider, surface } = spent.handedOver
  if (userId === null) return { ok: false, check: 'person' }
  if (!isSurface(surface)) return { ok: false, check: 'surface' }
  return { ok: true, userId, provider, surface }
}

/**
 * `POST /api/auth/redeem {handover, verifier, pushDevices?}`: the only place a sign-in with a provider becomes a session. The
 * hand-over is read and deleted by one statement, so it works once whatever happens next; the verifier must be the one
 * whose hash the start was given, compared in constant time, so a hand-over copied out of an address is no use to
 * anyone but the page that started the trip. A same-origin JSON request, like the start. Answers whose account it is,
 * with the session cookie and the device mark that puts this browser's next start in the lane of those who have signed
 * in before, counted as this person. `pushDevices` are the page's own push devices, which go on in the new session
 * (`namedDevices.ts`). A refusal names nobody.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  const { named, rest } = takeNamedDevices(await readJson<unknown>(request, MAX_BODY_BYTES))
  const asked = readHandover(rest)
  const now = new Date()
  const checked = signsIn(await spendHandover(env.DB, asked, ['sign-in'], now))
  if (!checked.ok) {
    // eslint-disable-next-line no-console
    console.log({ event: 'sign-in-redeem', outcome: 'refused', check: checked.check })
    throw signInSpent()
  }
  const { userId } = checked
  const session = { userId, provider: checked.provider, surface: checked.surface }
  const { response } = await answerWithSession(request, env, session, now, named)
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-redeem', outcome: 'signed-in', user: userId })
  return response
}
