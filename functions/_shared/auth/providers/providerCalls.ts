import { HttpError } from '#functions/_shared/http.ts'
import type { KeyInSet } from '#functions/_shared/jwt/keySetCache.ts'
import { appleClientSecret } from './appleClientSecret'
import {
  providerKeys,
  verifyAppleIdToken,
  verifyGoogleIdToken,
  type AppleIdentity,
  type GoogleIdentity,
} from './idTokens'
import { postForm, type PostDeps } from './postForm'
import { appleSettings, googleSettings, type ProviderEnv } from './providerSettings'

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token'
export const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke'

export interface ProviderDeps extends PostDeps {
  /** The providers' published keys; the shared cache unless a test passes its own. */
  keys?: KeyInSet
}

/** The token endpoint's answer as fields; anything that is not a JSON object is null. */
function fieldsOf(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

interface TokenAnswer {
  idToken: string
  refreshToken: string | null
}

/** The ID token, and Apple's refresh token; everything else in the answer is dropped. */
function readTokenAnswer(body: string): TokenAnswer | null {
  const fields = fieldsOf(body)
  if (fields === null || typeof fields.id_token !== 'string') return null
  return {
    idToken: fields.id_token,
    refreshToken: typeof fields.refresh_token === 'string' ? fields.refresh_token : null,
  }
}

/** A code the provider will not exchange (used, expired, or for another client) is a failed sign-in. */
const codeRefused = () => new HttpError(401, 'Not authenticated')

/**
 * Exchanges Google's code, with the client's secret and the flow's PKCE verifier, at Google's token endpoint, and
 * verifies the ID token that comes back against the flow's nonce.
 */
export async function exchangeGoogleCode(
  env: ProviderEnv,
  input: { code: string; redirectUri: string; codeVerifier: string; nonce: string },
  deps: ProviderDeps = {},
): Promise<GoogleIdentity> {
  const settings = googleSettings(env)
  const answer = await postForm(
    {
      provider: 'google',
      call: 'token',
      url: GOOGLE_TOKEN_URL,
      form: {
        grant_type: 'authorization_code',
        code: input.code,
        client_id: settings.clientId,
        client_secret: settings.clientSecret,
        redirect_uri: input.redirectUri,
        code_verifier: input.codeVerifier,
      },
      read: readTokenAnswer,
      refused: codeRefused(),
    },
    deps,
  )
  const now = deps.now ?? Date.now
  return verifyGoogleIdToken(
    answer.idToken,
    { clientId: settings.clientId, nonce: input.nonce },
    deps.keys ?? providerKeys,
    now() / 1000,
  )
}

/**
 * Exchanges Apple's code, with a client secret made for this call, at Apple's token endpoint, and verifies the ID token
 * that comes back against the flow's nonce. Apple has no PKCE; its code is bound by the client secret and the nonce.
 * The refresh token is what revoking the sign-in needs later.
 */
export async function exchangeAppleCode(
  env: ProviderEnv,
  input: { code: string; redirectUri: string; nonce: string },
  deps: ProviderDeps = {},
): Promise<{ identity: AppleIdentity; refreshToken: string | null }> {
  const settings = appleSettings(env)
  const now = deps.now ?? Date.now
  const answer = await postForm(
    {
      provider: 'apple',
      call: 'token',
      url: APPLE_TOKEN_URL,
      form: {
        client_id: settings.servicesId,
        client_secret: await appleClientSecret(settings, now()),
        code: input.code,
        grant_type: 'authorization_code',
        redirect_uri: input.redirectUri,
      },
      read: readTokenAnswer,
      refused: codeRefused(),
    },
    deps,
  )
  const identity = await verifyAppleIdToken(
    answer.idToken,
    { audiences: settings.audiences, nonce: input.nonce },
    deps.keys ?? providerKeys,
    now() / 1000,
  )
  return { identity, refreshToken: answer.refreshToken }
}

/** Tells Apple to end this app's hold on a person's Apple sign-in, as Apple asks when an account is deleted. */
export async function revokeAppleToken(
  env: ProviderEnv,
  refreshToken: string,
  deps: ProviderDeps = {},
): Promise<void> {
  const settings = appleSettings(env)
  const now = deps.now ?? Date.now
  await postForm(
    {
      provider: 'apple',
      call: 'revoke',
      url: APPLE_REVOKE_URL,
      form: {
        client_id: settings.servicesId,
        client_secret: await appleClientSecret(settings, now()),
        token: refreshToken,
        token_type_hint: 'refresh_token',
      },
      read: () => true,
      // Apple understood and refused: our settings, not its availability, so the caller can tell the two apart.
      refused: new HttpError(502, 'Apple refused to revoke the sign-in'),
    },
    deps,
  )
}
