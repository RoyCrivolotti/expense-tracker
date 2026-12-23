/**
 * The way in for Apple's reviewer, who has no Google or Apple account of Keel's: a code Roy gives Apple with each build,
 * set as `REVIEW_SIGN_IN_CODE` for as long as the review lasts. It opens one person, made from the made-up demo ledger,
 * and nobody else. While the code is not set the route is a 404, the sign-in screen shows no link to it, and every
 * session it made ends at its next request, so clearing the code after a review closes the door at once.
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

/** Whether a session made by the review sign-in may still be used: only while the code is set. */
export function reviewSessionsLive(env: Pick<Env, 'REVIEW_SIGN_IN_CODE'>): boolean {
  return reviewCodeOf(env) !== null
}
