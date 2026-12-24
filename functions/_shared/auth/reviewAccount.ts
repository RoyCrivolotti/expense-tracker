/**
 * The account Apple's reviewer signs in to with a code: a person whose one sign-in has the review provider, which no
 * Google or Apple answer can give. It is never entitled, on purpose, so the 90-day removal must leave it out by name.
 */
import { REVIEW_PROVIDER } from './reviewSignIn'

/** SQL that is true when the person numbered by `userId` (a column or a parameter) is the review account. */
export function isReviewAccountSql(userId: string): string {
  return `EXISTS (SELECT 1 FROM user_identities WHERE user_id = ${userId} AND provider = '${REVIEW_PROVIDER}')`
}
