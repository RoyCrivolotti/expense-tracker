import { signEs256Jwt } from '#functions/_shared/es256.ts'
import { importApplePrivateKey } from '#functions/_shared/apple/appleRequestToken.ts'
import { notConfigured, type AppleSettings } from './providerSettings'

/** Apple accepts up to six months; one token request only has to outlive itself. */
export const APPLE_CLIENT_SECRET_LIFETIME_S = 5 * 60

/**
 * Apple's "client secret" for its token and revoke endpoints: a token the server signs itself with the Sign in with
 * Apple key (ES256), issued by the team, about the Services ID, for Apple. A fresh one is made per call. A key that
 * cannot be read is a 503 naming the setting, never repeating its value.
 */
export async function appleClientSecret(
  settings: AppleSettings,
  nowMs: number,
): Promise<string> {
  let key: CryptoKey
  try {
    key = await importApplePrivateKey(settings.privateKey)
  } catch {
    return notConfigured('apple', 'APPLE_PRIVATE_KEY', 'is not a P-256 private key')
  }
  const iat = Math.floor(nowMs / 1000)
  return signEs256Jwt(
    key,
    { alg: 'ES256', kid: settings.keyId },
    {
      iss: settings.teamId,
      sub: settings.servicesId,
      aud: 'https://appleid.apple.com',
      iat,
      exp: iat + APPLE_CLIENT_SECRET_LIFETIME_S,
    },
  )
}
