import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { answerWithSession } from '#functions/_shared/auth/answerWithSession.ts'
import { findOrCreateUser } from '#functions/_shared/auth/findUser.ts'
import { addressKey, countInTotal, giveBack, holdToOwnLimit } from '#functions/_shared/auth/rateCounter.ts'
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
 * A wrong code, and any body that is not exactly a code, is the same 401, and only those are counted. An address (an
 * IPv4 address or an IPv6 /64) that has had five wrong tries this minute is a 429 before its body is read, right code
 * or wrong, and that 429 writes nothing; so from one address a guess is answered five times a minute. Past sixty wrong
 * tries a minute from everyone, a wrong try is a 429 instead of a 401. That total is counted only once the code is found
 * wrong, so tries from other addresses never keep the reviewer out: only their own address's tries can. Across many
 * addresses a guesser still learns "wrong" from every answer, and what protects the code there is its 24 random
 * characters or more. The code is never logged.
 *
 * The right code makes the review person if they do not exist, fills their ledger with the demo rows once, and starts it,
 * so the reviewer opens on a ledger with something in it. Answers as a redeem does.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  if (!reviewSignInOn(env)) throw new HttpError(404, 'Not found')
  const now = new Date()
  const address = await addressKey(request, env.SIGN_IN_RATE_KEY ?? '')
  // Counted before the code is looked at, so an address past its five learns nothing until its minute is over.
  await holdToOwnLimit(env.DB, 'review', address, now)
  const tried = readTry(await readCappedText(request, MAX_BODY_BYTES))
  if (tried === null || !(await isReviewCode(env, tried.code))) {
    // The total only after the code is found wrong: counted before, strangers could spend it and keep the reviewer out.
    await countInTotal(env.DB, 'review', now)
    // eslint-disable-next-line no-console
    console.log({ event: 'sign-in-review', outcome: 'refused' })
    throw wrongCode()
  }
  // The right code is never counted, so the reviewer's own sign-ins never use up their tries.
  await giveBack(env.DB, 'review', address, now)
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
  if ((await users.startLedger(userId, now, TERMS_VERSION)) === 'gone') throw signInSpent()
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
