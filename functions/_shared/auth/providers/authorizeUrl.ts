import type { Env } from '#functions/_shared/env.ts'
import { callbackUri } from '../providerAnswer'
import { pkceChallenge } from '../signInFlows'
import { appleSettings, googleSettings, type SignInProvider } from './providerSettings'

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const APPLE_AUTHORIZE_URL = 'https://appleid.apple.com/auth/authorize'

/** Where the person goes to sign in: the provider's own page, with this trip's state, nonce and (Google) challenge. */
export async function authorizeUrl(
  request: Request,
  env: Env,
  provider: SignInProvider,
  trip: { state: string; nonce: string; pkceVerifier: string | null },
): Promise<string> {
  const redirectUri = callbackUri(request, provider)
  if (provider === 'google') {
    const url = new URL(GOOGLE_AUTHORIZE_URL)
    url.search = new URLSearchParams({
      client_id: googleSettings(env).clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state: trip.state,
      nonce: trip.nonce,
      code_challenge: await pkceChallenge(trip.pkceVerifier as string),
      code_challenge_method: 'S256',
      // Someone with two Google accounts picks one every time.
      prompt: 'select_account',
    }).toString()
    return url.toString()
  }
  const url = new URL(APPLE_AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: appleSettings(env).servicesId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'email',
    // Apple requires a form post whenever a scope is asked for.
    response_mode: 'form_post',
    state: trip.state,
    nonce: trip.nonce,
  }).toString()
  return url.toString()
}
