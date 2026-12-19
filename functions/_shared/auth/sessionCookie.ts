/**
 * The session cookie. Deployed, its name carries the `__Host-` prefix, which a browser accepts only with `Secure`,
 * `Path=/` and no `Domain`, so a page on a sibling subdomain cannot plant one that shadows Keel's. On a local
 * development host, which has no https, the name is plain and the cookie is not `Secure`.
 */
const DEPLOYED_NAME = '__Host-keel_session'
const LOCAL_NAME = 'keel_session'

/**
 * 400 days, the longest Chrome keeps any cookie, and more than the year a session may last: the row decides when it is
 * over, and a sign-in after that still says which session it replaces, so the device's notifications go on
 * (`answerWithSession.ts`). The cookie is set once, never renewed.
 */
export const SESSION_MAX_AGE_SECONDS = 400 * 24 * 60 * 60

/** 32 random bytes in base64url without padding. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

export function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export function sessionCookieName(hostname: string): string {
  return isLocalHostname(hostname) ? LOCAL_NAME : DEPLOYED_NAME
}

/**
 * The session token the request carries, or null when it has none or carries something that is not a token's shape.
 * Only the name for this host is read: a deployed host never takes the plain name, which any sibling could set.
 */
export function readSessionToken(request: Request): string | null {
  const name = sessionCookieName(new URL(request.url).hostname)
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== name) continue
    const value = part.slice(at + 1).trim()
    return TOKEN_SHAPE.test(value) ? value : null
  }
  return null
}

/** What every cookie of the app's own sign-in is set with, on `hostname`: never readable by script, never sent on another site's POST. */
export function attributesFor(hostname: string): string {
  return isLocalHostname(hostname) ? 'Path=/; HttpOnly; SameSite=Lax' : 'Path=/; Secure; HttpOnly; SameSite=Lax'
}

/** The `Set-Cookie` value that starts a session on `hostname`. */
export function sessionCookie(
  hostname: string,
  token: string,
): string {
  return `${sessionCookieName(hostname)}=${token}; ${attributesFor(hostname)}; Max-Age=${SESSION_MAX_AGE_SECONDS}`
}

/** The `Set-Cookie` value that makes the browser drop it. */
export function clearedSessionCookie(hostname: string): string {
  return `${sessionCookieName(hostname)}=; ${attributesFor(hostname)}; Max-Age=0`
}
