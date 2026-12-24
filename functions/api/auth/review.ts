import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { answerWithSession } from '#functions/_shared/auth/answerWithSession.ts'
import { findOrCreateUser } from '#functions/_shared/auth/findUser.ts'
import { addressKey, admitAndRun, admittedOnly } from '#functions/_shared/auth/rateCounter.ts'
import { isReviewCode } from '#functions/_shared/auth/reviewChecks.ts'
import {
  REVIEW_PROVIDER,
  REVIEW_SUBJECT,
  reviewSessionProvider,
  reviewSignInOn,
} from '#functions/_shared/auth/reviewSignIn.ts'
import { isSurface, signInSpent, type Surface } from '#functions/_shared/auth/sessions.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, readCappedText } from '#functions/_shared/http.ts'
import { fillDemoLedger } from '#functions/_shared/review/demoLedger.ts'
import { ownerOf } from '#src/domain/users.ts'
import { TERMS_VERSION } from '#src/domain/terms.ts'

const MAX_BODY_BYTES = 1024
const FIELDS = ['code', 'surface']

/** The one answer to a try that does not open the review ledger, whatever was wrong with it. */
const wrongCode = () => new HttpError(401, 'That code didn’t work', {}, 'wrong_code')

/** The code and surface a try names, or null for anything that is not exactly that. Nothing it holds is thrown back. */
function readTry(text: string): { code: string; surface: Surface } | null {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const fields = body as Record<string, unknown>
  if (Object.keys(fields).some((name) => !FIELDS.includes(name))) return null
  const { code, surface = 'web' } = fields
  if (typeof code !== 'string' || !isSurface(surface)) return null
  return { code, surface }
}

/**
 * `POST /api/auth/review {code, surface?}`: signs Apple's reviewer in, as the one review person, while
 * `REVIEW_SIGN_IN_CODE` is set (`reviewSignIn.ts`); a 404 otherwise, decided before anything the request carries is read.
 * A wrong code, and any body that is not exactly a code, is the same 401, and only those are counted, after the code is
 * compared: five a minute from one address (an IPv4 address or an IPv6 /64), sixty a minute from everyone, past which a
 * wrong try is a 429 that writes and logs nothing. That count bounds what a flood can write and keeps one address from
 * spending the sixty; it does not slow a guesser, since every try is compared and a 429 says "wrong" as a 401 does. What
 * protects the code is its length: 24 characters or more, made with `openssl rand -base64 24` (192 random bits), and it
 * opens only the demo account. The right code is never counted, so wrong tries from anywhere cannot lock the reviewer
 * out. The code is never logged.
 *
 * The right code makes the review person if they do not exist, fills their ledger with the demo rows once, and starts it,
 * so the reviewer opens on a ledger with something in it. Answers as a redeem does.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  if (!reviewSignInOn(env)) throw new HttpError(404, 'Not found')
  const now = new Date()
  const tried = readTry(await readCappedText(request, MAX_BODY_BYTES))
  if (tried === null || !(await isReviewCode(env, tried.code))) {
    // Only a wrong try is counted, so nobody can spend the reviewer's tries: the right code always gets in. The count
    // bounds writes, not guessing: this try's code has already been compared.
    await admitAndRun(
      env.DB,
      'review',
      await addressKey(request, env.SIGN_IN_RATE_KEY ?? ''),
      now,
      admittedOnly(env.DB),
    )
    // eslint-disable-next-line no-console
    console.log({ event: 'sign-in-review', outcome: 'refused' })
    throw wrongCode()
  }
  const found = await findOrCreateUser(
    env.DB,
    {
      provider: REVIEW_PROVIDER,
      subject: REVIEW_SUBJECT,
      email: null,
      emailVerified: false,
      hostedDomain: null,
      emailIsRelay: false,
      appleTeamId: null,
      refreshToken: null,
    },
    now,
  )
  // Only a Google address can be refused.
  if (found.kind === 'refused') throw new HttpError(500, 'The review sign-in was refused')
  const { userId } = found
  const users = createD1UserRepository(env)
  const user = await users.findUser(userId)
  if (user === null) throw signInSpent()
  const filled = await fillDemoLedger(env.DB, ownerOf(user), now)
  // Started but not entitled: the reviewer sees everything and buys the subscription with a Sandbox account to change it.
  // So no free month either, and none noted when the account is deleted.
  const noMonth = { beganAt: null, notEntitledSince: now.toISOString() }
  if ((await users.startLedger(userId, now, TERMS_VERSION, noMonth)) === 'gone') throw signInSpent()
  const { response } = await answerWithSession(
    request,
    env,
    { userId, provider: (await reviewSessionProvider(env)) ?? REVIEW_PROVIDER, surface: tried.surface },
    now,
    undefined,
  )
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-review', outcome: 'signed-in', user: userId, filled })
  return response
}
