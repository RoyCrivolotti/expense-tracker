import { answerWithSession } from '#functions/_shared/auth/answerWithSession.ts'
import { devSignInOn } from '#functions/_shared/auth/devSignIn.ts'
import { findOrCreateUser } from '#functions/_shared/auth/findUser.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, readJson } from '#functions/_shared/http.ts'

const MAX_BODY_BYTES = 512
const MAX_EMAIL_LENGTH = 254
const EMAIL = /^[^\s@]+@[^\s@]+$/

function readEmail(body: unknown): string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => name !== 'email')
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) throw new HttpError(400, 'email must be an address')
  return email
}

/**
 * `POST /api/auth/dev {email}`: signs a test person in with no provider, on a local development host only; a 404
 * anywhere else (`devSignIn.ts`), decided before anything the request carries is read. The same address is the same
 * person each time. It is a sign-in of its own kind (`test`), so it never opens the ledger of someone who signs in with
 * Google or Apple, nor a carried-over one, whatever address it is given. Answers as a redeem does.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  if (!devSignInOn(request, env)) throw new HttpError(404, 'Not found')
  const email = readEmail(await readJson<unknown>(request, MAX_BODY_BYTES))
  const now = new Date()
  const found = await findOrCreateUser(
    env.DB,
    {
      provider: 'test',
      subject: email,
      email,
      emailVerified: false,
      hostedDomain: null,
      emailIsRelay: false,
      appleTeamId: null,
      refreshToken: null,
    },
    now,
  )
  // Only a Google address can be refused.
  if (found.kind === 'refused') throw new HttpError(500, 'The test sign-in was refused')
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-dev', user: found.userId })
  return answerWithSession(request, env, { userId: found.userId, provider: 'test', surface: 'web' }, now)
}
