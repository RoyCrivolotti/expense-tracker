/**
 * Signing a compact JWT with ES256 on WebCrypto alone, for the senders that have to prove who they are to another
 * service: web push (VAPID) and Apple's App Store Server API. Verifying someone else's token is a different job, with
 * its own checks, in `access/accessJwt.ts`.
 */
const text = new TextEncoder()

export function base64urlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

export function base64urlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** `header.claims.signature`, each part base64url, signed with a P-256 ECDSA key that may sign. */
export async function signEs256Jwt(
  key: CryptoKey,
  header: object,
  claims: object,
): Promise<string> {
  const encode = (value: object) => base64urlEncode(text.encode(JSON.stringify(value)))
  const input = `${encode(header)}.${encode(claims)}`
  // WebCrypto answers the 64-byte r||s form that JOSE wants, not DER.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(input)),
  )
  return `${input}.${base64urlEncode(signature)}`
}
