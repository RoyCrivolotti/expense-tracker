import { HttpError } from '../http'

/** The key of one key set that a token's `kid` names, or null when the set holds none by that id. */
export type KeyForKid = (keyId: string) => Promise<CryptoKey | null>

/** What a token must say to be accepted, besides being signed by a key of the set. */
export interface TokenRules {
  /** `iss` must be one of these. */
  issuers: readonly string[]
  /** `aud`, a string or a list, must name one of these. */
  audiences: readonly string[]
  /** Whether `iat` must be a number and not in the future. Access tokens have never been checked against it. */
  checkIssuedAt: boolean
  /** Starts the log line of every refusal, which then gives the reason. */
  logAs: string
}

/** A token is accepted this long after `exp` and this long before `nbf` or `iat`, for clocks that disagree a little. */
const LEEWAY_SECONDS = 60

/** Every refusal is the same 401 to the caller; the reason goes to the log, never the token. */
export function refuseToken(
  logAs: string,
  reason: string,
): never {
  console.warn(`${logAs}: ${reason}`)
  throw new HttpError(401, 'Not authenticated')
}

function decodeBase64Url(
  part: string,
  logAs: string,
): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) refuseToken(logAs, 'token is not base64url')
  const padded = part
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(part.length / 4) * 4, '=')
  let binary: string
  try {
    binary = atob(padded)
  } catch {
    // A length of 1 more than a multiple of 4 is no base64 at all, and atob throws rather than decoding it.
    return refuseToken(logAs, 'token is not base64url')
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function decodeJson(
  part: string,
  logAs: string,
): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(part, logAs)))
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch (error) {
    if (error instanceof HttpError) throw error
  }
  return refuseToken(logAs, 'token part is not a JSON object')
}

function audiences(aud: unknown): string[] {
  if (typeof aud === 'string') return [aud]
  return Array.isArray(aud) ? aud.filter((a): a is string => typeof a === 'string') : []
}

function checkClaims(
  claims: Record<string, unknown>,
  rules: TokenRules,
  nowSeconds: number,
): Record<string, unknown> {
  const refuse: (reason: string) => never = (reason) => refuseToken(rules.logAs, reason)
  if (typeof claims.iss !== 'string' || !rules.issuers.includes(claims.iss)) refuse('wrong issuer')
  if (!audiences(claims.aud).some((aud) => rules.audiences.includes(aud))) refuse('wrong audience')
  if (typeof claims.exp !== 'number' || claims.exp + LEEWAY_SECONDS < nowSeconds) refuse('token expired')
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - LEEWAY_SECONDS > nowSeconds)) {
    refuse('token not valid yet')
  }
  if (rules.checkIssuedAt && (typeof claims.iat !== 'number' || claims.iat - LEEWAY_SECONDS > nowSeconds)) {
    refuse('token issued in the future')
  }
  return claims
}

/**
 * Verifies a signed token: RS256 only, signed by the key of one key set that its `kid` names, from an issuer and for
 * an audience the rules accept, not expired. Returns its claims, for the caller to check what is particular to it.
 */
export async function verifyRs256Token(
  token: string,
  keyFor: KeyForKid,
  rules: TokenRules,
  nowSeconds: number,
): Promise<Record<string, unknown>> {
  const refuse: (reason: string) => never = (reason) => refuseToken(rules.logAs, reason)
  const parts = token.split('.')
  if (parts.length !== 3) refuse('token does not have three parts')
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string]
  const header = decodeJson(headerPart, rules.logAs)
  if (header.alg !== 'RS256') refuse('token is not RS256')
  if (typeof header.kid !== 'string') refuse('token names no key')
  const key = await keyFor(header.kid)
  if (!key) refuse('token names a key the team does not publish')
  const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`)
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    decodeBase64Url(signaturePart, rules.logAs),
    signed,
  )
  if (!valid) refuse('signature does not match')
  return checkClaims(decodeJson(payloadPart, rules.logAs), rules, nowSeconds)
}
