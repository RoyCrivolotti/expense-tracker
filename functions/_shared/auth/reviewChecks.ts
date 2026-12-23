/**
 * What only the review route checks, apart from `reviewSignIn.ts`, which the middleware reads on every request.
 */
import { reviewCodeOf } from './reviewSignIn'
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

