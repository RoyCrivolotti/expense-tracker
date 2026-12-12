import { base64urlDecode, signEs256Jwt } from '../es256'

/** The In-App Purchase key's identity in App Store Connect, and the app the token speaks for. */
export interface AppleKeyIdentity {
  keyId: string
  issuerId: string
  bundleId: string
}

/** Apple refuses a token whose `exp` is more than 60 minutes after its `iat`. */
export const APPLE_TOKEN_MAX_LIFETIME_S = 60 * 60
/** A fresh token per request, so it only has to outlive that one call. */
export const APPLE_TOKEN_LIFETIME_S = 5 * 60

/**
 * The In-App Purchase private key as App Store Connect hands it over: a `.p8` file holding a PKCS#8 key in PEM armour.
 * The armour and line breaks, real or written as a backslash and an `n`, are dropped, so the secret may be stored
 * either way. Throws on anything that is not a P-256 signing key; the message never repeats the value.
 */
export async function importApplePrivateKey(secret: string): Promise<CryptoKey> {
  const body = secret
    .replace(/-----[A-Z ]+-----/g, '')
    .replace(/\\n/g, '')
    .replace(/\s+/g, '')
  if (body === '') throw new Error('Apple private key is empty')
  let der: Uint8Array<ArrayBuffer>
  try {
    // Standard base64 decodes here too: `+`, `/` and padding pass through untouched.
    der = base64urlDecode(body) as Uint8Array<ArrayBuffer>
  } catch {
    throw new Error('Apple private key is not base64')
  }
  try {
    return await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  } catch {
    throw new Error('Apple private key is not a P-256 PKCS#8 key')
  }
}

/** The bearer token for one request to the App Store Server API, signed with the In-App Purchase key. */
export async function appleRequestToken(
  key: CryptoKey,
  identity: AppleKeyIdentity,
  nowMs: number,
  lifetimeS: number = APPLE_TOKEN_LIFETIME_S,
): Promise<string> {
  if (!(lifetimeS > 0 && lifetimeS <= APPLE_TOKEN_MAX_LIFETIME_S)) {
    throw new RangeError(`Apple request token lifetime must be 1 to ${APPLE_TOKEN_MAX_LIFETIME_S} seconds`)
  }
  const iat = Math.floor(nowMs / 1000)
  return signEs256Jwt(
    key,
    { alg: 'ES256', kid: identity.keyId, typ: 'JWT' },
    { iss: identity.issuerId, iat, exp: iat + lifetimeS, aud: 'appstoreconnect-v1', bid: identity.bundleId },
  )
}
