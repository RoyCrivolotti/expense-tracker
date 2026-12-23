/**
 * The way in for Apple's reviewer, who has no Google or Apple account of Keel's: a code Roy gives Apple with each build,
 * set as `REVIEW_SIGN_IN_CODE` for as long as the review lasts. It opens one person, made from the made-up demo ledger,
 * and nobody else. While the code is not set the route is a 404 and the sign-in screen shows no link to it. A session it
 * made carries a keyed hash of the code it was made under, and ends at its first request once that is not the code set:
 * clearing the code after a review, or setting another for the next, closes the door on every earlier one.
 */
import type { Env } from '../env'

/** The one sign-in the code opens. No provider vouches for it, so nothing but this route can name it. */
export const REVIEW_PROVIDER = 'review'
export const REVIEW_SUBJECT = 'reviewer'

/** A code shorter than this is taken as no code: a guessable one must not open anything. */
export const REVIEW_CODE_MIN_LENGTH = 24

/** The code, or null when none long enough is set. */
export function reviewCodeOf(env: Pick<Env, 'REVIEW_SIGN_IN_CODE'>): string | null {
  const code = (env.REVIEW_SIGN_IN_CODE ?? '').trim()
  return code.length >= REVIEW_CODE_MIN_LENGTH ? code : null
}

/**
 * Whether the review sign-in exists: a code long enough is set, and so is the counter's key, without which its tries
 * cannot be counted.
 */
export function reviewSignInOn(env: Pick<Env, 'REVIEW_SIGN_IN_CODE' | 'SIGN_IN_RATE_KEY'>): boolean {
  return reviewCodeOf(env) !== null && (env.SIGN_IN_RATE_KEY ?? '').trim() !== ''
}

/** Whether a session was made by the review sign-in, under any code. */
export const isReviewSession = (provider: string): boolean =>
  provider === REVIEW_PROVIDER || provider.startsWith(`${REVIEW_PROVIDER}:`)

/**
 * What a review session made under the code set now records as its provider: `review:` and the first 16 bytes of an
 * HMAC-SHA-256 of the code, keyed by `SIGN_IN_RATE_KEY`. Never the code. Null while the review sign-in is off, which no
 * session's provider is.
 */
export async function reviewSessionProvider(
  env: Pick<Env, 'REVIEW_SIGN_IN_CODE' | 'SIGN_IN_RATE_KEY'>,
): Promise<string | null> {
  const code = reviewCodeOf(env)
  if (code === null || !reviewSignInOn(env)) return null
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode((env.SIGN_IN_RATE_KEY ?? '').trim()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`review-session\n${code}`)))
  return `${REVIEW_PROVIDER}:${[...mac.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
