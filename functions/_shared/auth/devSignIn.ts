import { isLocalDevelopmentHost } from '../access/accessIdentity'
import type { Env } from '../env'

/**
 * Whether the test sign-in exists for this request. It signs in whoever asks, so it exists only where a request cannot
 * come from a stranger: the address the request was routed by is a local development host, which no deployed request's
 * ever is, and `AUTH_DEV_SIGN_IN` is exactly `1`, which only `npm run dev:local` sets. Either one missing is a 404. The
 * `Host` and forwarding headers are never read, so a request to a deployed host cannot claim to be local.
 */
export function devSignInOn(
  request: Request,
  env: Pick<Env, 'AUTH_DEV_SIGN_IN'>,
): boolean {
  return isLocalDevelopmentHost(request) && env.AUTH_DEV_SIGN_IN === '1'
}
