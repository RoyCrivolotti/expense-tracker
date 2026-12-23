/**
 * The two checks only the review routes make, apart from `reviewSignIn.ts`, which the middleware reads on every request.
 */
import { firstSignIn } from './proof'
import { REVIEW_PROVIDER, reviewCodeOf } from './reviewSignIn'
import { sameBytes } from './sameBytes'
import type { Env } from '../env'

const sha256 = async (text: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

/**
 * Whether `given` is the code. Both are hashed first, so what is compared is always 32 bytes and the time taken says
 * nothing about how much of the code was right, or how long it is.
 */
export async function isReviewCode(
  env: Pick<Env, 'REVIEW_SIGN_IN_CODE'>,
  given: string,
): Promise<boolean> {
  const code = reviewCodeOf(env)
  if (code === null) return false
  const [expected, received] = await Promise.all([sha256(code), sha256(given)])
  return sameBytes(expected, received)
}

/**
 * Whether the person is the review person: their first sign-in is the review code's, which no provider can make. They
 * have no other sign-in, so they can never confirm it is them, and deleting their account, which Apple asks a reviewer to
 * try, needs no proof from them. No one else is spared it.
 */
export async function isReviewPerson(
  db: D1Database,
  userId: number,
): Promise<boolean> {
  return (await firstSignIn(db, userId))?.provider === REVIEW_PROVIDER
}
