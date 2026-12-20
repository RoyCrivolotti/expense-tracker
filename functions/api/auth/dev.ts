import { answerWithSession } from '#functions/_shared/auth/answerWithSession.ts'
import { devSignInOn } from '#functions/_shared/auth/devSignIn.ts'
import { findOrCreateUser } from '#functions/_shared/auth/findUser.ts'
import { firstSignIn, stampProof } from '#functions/_shared/auth/proof.ts'
import { isSurface, type Surface } from '#functions/_shared/auth/sessions.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, readJson } from '#functions/_shared/http.ts'
import { takeNamedDevices } from '#functions/_shared/push/namedDevices.ts'

const MAX_BODY_BYTES = 1024
const MAX_EMAIL_LENGTH = 254
const EMAIL = /^[^\s@]+@[^\s@]+$/

const FIELDS = ['email', 'proof', 'surface']

interface DevSignIn {
  email: string
  /** Whether the new session is to hold a fresh proof, as after confirming it is the person. */
  proof: boolean
  surface: Surface
}

function readDevSignIn(body: unknown): DevSignIn {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => !FIELDS.includes(name))
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) throw new HttpError(400, 'email must be an address')
  if (fields.proof !== undefined && typeof fields.proof !== 'boolean') {
    throw new HttpError(400, 'proof must be true or false')
  }
  const { surface = 'web' } = fields
  if (!isSurface(surface)) throw new HttpError(400, 'Unknown surface')
  return { email, proof: fields.proof === true, surface }
}

const notFirst = () =>
  new HttpError(409, 'The test sign-in is not this person’s first sign-in', {}, 'not_first_sign_in')

/**
 * `POST /api/auth/dev {email, proof?, surface?, pushDevices?}`: signs a test person in with no provider, on a local development host
 * only; a 404 anywhere else (`devSignIn.ts`), decided before anything the request carries is read. The same address is
 * the same person each time. It is a sign-in of its own kind (`test`), so it never opens the ledger of someone who
 * signs in with Google or Apple, nor a carried-over one, whatever address it is given. `surface` is a start's, `web`
 * when left out, and `pushDevices` a redeem's. Answers as a redeem does.
 *
 * With `proof`, the session it makes, and no other, also holds a fresh proof that it is the person (`proof.ts`), for
 * work on what needs one. The rule is the real one: only a first sign-in proves, so it is refused for anyone whose first
 * is Google or Apple, even where a test sign-in was added to them.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  if (!devSignInOn(request, env)) throw new HttpError(404, 'Not found')
  const { named, rest } = takeNamedDevices(await readJson<unknown>(request, MAX_BODY_BYTES))
  const { email, proof, surface } = readDevSignIn(rest)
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
  const { userId } = found
  // Asked before the session is made, so a refusal leaves none behind.
  if (proof && (await firstSignIn(env.DB, userId))?.provider !== 'test') throw notFirst()
  const session = { userId, provider: 'test', surface }
  const { response, sessionHash } = await answerWithSession(request, env, session, now, named)
  if (proof && !(await stampProof(env.DB, sessionHash, { provider: 'test', subject: email }, now))) throw notFirst()
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-in-dev', user: userId })
  return response
}
