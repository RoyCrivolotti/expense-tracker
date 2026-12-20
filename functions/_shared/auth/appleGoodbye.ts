/**
 * Ending a person's Apple sign-in at Apple, which Apple asks for when an account is deleted. The tokens that do it are
 * on the sign-ins a removal deletes, so they are read before it and used after it: a removal that fails must leave the
 * person able to sign in.
 */
import type { Env } from '../env'
import { HttpError } from '../http'
import { appleClientSecret } from './providers/appleClientSecret'
import { revokeAppleToken } from './providers/providerCalls'
import { appleSettings } from './providers/providerSettings'

/** What the person is told when a setting stops their account being deleted; the log says which. */
export const NOT_SET_UP = 'Deleting an account is not available right now'

/** Tells Apple. Answers whether every Apple sign-in was ended there, and never throws: the person is gone by then. */
export type TellApple = () => Promise<boolean>

/**
 * Reads what telling Apple will take. Throws 503 `not_set_up` when there is a token and Apple's settings are missing or
 * cannot be used, which is for the operator to mend before anybody is removed. A sign-in Apple gave no token for cannot
 * be ended from here.
 */
export async function readyToTellApple(
  env: Env,
  userId: number,
): Promise<TellApple> {
  const { results } = await env.DB.prepare(
    "SELECT apple_refresh_token AS token FROM user_identities WHERE user_id = ? AND provider = 'apple'",
  )
    .bind(userId)
    .all<{ token: string | null }>()
  const tokens = results.flatMap(({ token }) => (token ? [token] : []))
  if (tokens.length > 0) await assertUsable(env)
  return async () => {
    // Each call is cut off after five seconds and logged where it is made, without the token.
    const ended = await Promise.allSettled(tokens.map((token) => revokeAppleToken(env, token)))
    return tokens.length === results.length && ended.every(({ status }) => status === 'fulfilled')
  }
}

async function assertUsable(env: Env): Promise<void> {
  try {
    await appleClientSecret(appleSettings(env), Date.now())
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    // The setting is named in the log already, by the check that failed.
    throw new HttpError(503, NOT_SET_UP, {}, 'not_set_up')
  }
}
