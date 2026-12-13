import { createKeySetCache, type KeyInSet } from '#functions/_shared/jwt/keySetCache.ts'
import { refuseToken, verifyRs256Token } from '#functions/_shared/jwt/rs256Token.ts'

/**
 * The checks on an ID token from Google or Apple. The signature, `alg`, issuer, audience and times are the shared RS256
 * check's; what is particular to sign-in is here. Only the token endpoint's own answer is ever passed in
 * (`providerCalls.ts`): a token that arrives any other way, such as the `id_token` field of Apple's form post, is never
 * read.
 *
 * The key sets are constants, so nothing in a request or in configuration can point the check at keys of its choosing.
 * Both publish RSA keys marked RS256, and nothing else is accepted.
 */
export const GOOGLE_KEY_SET_URL = 'https://www.googleapis.com/oauth2/v3/certs'
export const APPLE_KEY_SET_URL = 'https://appleid.apple.com/auth/keys'

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const APPLE_ISSUERS = ['https://appleid.apple.com']

const MAX_SUB_LENGTH = 255

/** Both providers' keys, kept apart per set URL, an hour in memory per isolate; see `createKeySetCache`. */
export const providerKeys = createKeySetCache({ logAs: 'sign-in: a provider key set could not be fetched' })

export interface GoogleIdentity {
  sub: string
  email: string
  /**
   * Google's own `email_verified`, passed on as it was read. The check below refuses a token without it, and the claim of
   * a carried-over ledger asks it again, so neither rests on the other.
   */
  emailVerified: boolean
  /** The Workspace domain (`hd`), or null for a consumer account. */
  hostedDomain: string | null
}

export interface AppleIdentity {
  sub: string
  /** Apple sends the address on the first sign-in and may leave it out later. */
  email: string | null
  emailVerified: boolean
  isPrivateEmail: boolean
  /** Set while the app is being moved to another developer team. */
  transferSub: string | null
}

/** Apple documents its flags as either a boolean or the string `"true"`, and Google's `email_verified` likewise. */
const isTrue = (value: unknown) => value === true || value === 'true'

async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/**
 * Whether the token's nonce is this flow's, in a time that does not depend on how much of it is right: two digests of
 * the same length are compared to the last byte.
 */
async function sameNonce(
  given: unknown,
  expected: string,
): Promise<boolean> {
  if (typeof given !== 'string') return false
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= (a[i] as number) ^ (b[i] as number)
  return difference === 0
}

interface Expected {
  keySetUrl: string
  issuers: readonly string[]
  audiences: readonly string[]
  nonce: string
  logAs: string
}

async function verifyIdToken(
  token: string,
  expected: Expected,
  keys: KeyInSet,
  nowSeconds: number,
): Promise<Record<string, unknown>> {
  if (expected.nonce === '') throw new Error('sign-in: no nonce to compare the ID token with')
  if (expected.audiences.length === 0) throw new Error('sign-in: no audience to accept the ID token for')
  const refuse: (reason: string) => never = (reason) => refuseToken(expected.logAs, reason)
  const claims = await verifyRs256Token(
    token,
    (keyId) => keys(expected.keySetUrl, keyId),
    {
      issuers: expected.issuers,
      audiences: expected.audiences,
      checkIssuedAt: true,
      logAs: expected.logAs,
    },
    nowSeconds,
  )
  // The shared check accepts a list naming ours among others; an ID token for us names us alone.
  if (typeof claims.aud !== 'string') refuse('audience is not one value')
  if (!(await sameNonce(claims.nonce, expected.nonce))) refuse('nonce does not match this sign-in')
  if (typeof claims.sub !== 'string' || claims.sub === '' || claims.sub.length > MAX_SUB_LENGTH) {
    refuse('subject is missing or too long')
  }
  return claims
}

/** A Google ID token for this client and this flow's nonce, whose address Google has verified. */
export async function verifyGoogleIdToken(
  token: string,
  expected: { clientId: string; nonce: string },
  keys: KeyInSet,
  nowSeconds: number,
): Promise<GoogleIdentity> {
  const logAs = 'sign-in: refused a Google ID token'
  const claims = await verifyIdToken(
    token,
    {
      keySetUrl: GOOGLE_KEY_SET_URL,
      issuers: GOOGLE_ISSUERS,
      audiences: [expected.clientId],
      nonce: expected.nonce,
      logAs,
    },
    keys,
    nowSeconds,
  )
  if (claims.azp !== undefined && claims.azp !== expected.clientId) refuseToken(logAs, 'azp names another client')
  if (typeof claims.email !== 'string' || claims.email === '') refuseToken(logAs, 'email is missing')
  if (!isTrue(claims.email_verified)) refuseToken(logAs, 'email is not verified')
  return {
    sub: claims.sub as string,
    email: claims.email,
    emailVerified: isTrue(claims.email_verified),
    hostedDomain: typeof claims.hd === 'string' ? claims.hd : null,
  }
}

/** An Apple ID token for one of these audiences and this flow's nonce, from a sign-in that supports a nonce. */
export async function verifyAppleIdToken(
  token: string,
  expected: { audiences: readonly string[]; nonce: string },
  keys: KeyInSet,
  nowSeconds: number,
): Promise<AppleIdentity> {
  const logAs = 'sign-in: refused an Apple ID token'
  const claims = await verifyIdToken(
    token,
    {
      keySetUrl: APPLE_KEY_SET_URL,
      issuers: APPLE_ISSUERS,
      audiences: expected.audiences,
      nonce: expected.nonce,
      logAs,
    },
    keys,
    nowSeconds,
  )
  // Without it, the nonce check above would prove nothing.
  if (!isTrue(claims.nonce_supported)) refuseToken(logAs, 'nonce is not supported')
  if (claims.email !== undefined && (typeof claims.email !== 'string' || claims.email === '')) {
    refuseToken(logAs, 'email is not text')
  }
  if (claims.transfer_sub !== undefined && (typeof claims.transfer_sub !== 'string' || claims.transfer_sub === '')) {
    refuseToken(logAs, 'transfer_sub is not text')
  }
  return {
    sub: claims.sub as string,
    email: claims.email ?? null,
    emailVerified: isTrue(claims.email_verified),
    isPrivateEmail: isTrue(claims.is_private_email),
    transferSub: claims.transfer_sub ?? null,
  }
}
