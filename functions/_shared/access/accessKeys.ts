import { createKeySetCache } from '../jwt/keySetCache'
import type { KeyForId } from './accessJwt'

interface Options {
  fetch?: typeof fetch
  now?: () => number
}

/** `<team>.cloudflareaccess.com`, from what an operator is likely to paste: no scheme, no path, lowercase. */
export function normalizeTeamDomain(raw: string): string | null {
  const host = raw
    .trim()
    .replace(/^https:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) ? host : null
}

/**
 * The team's signing keys, published at `https://<team>/cdn-cgi/access/certs` and kept by the shared key-set cache:
 * an hour in memory, fetched again for a key that is not held at most once a minute, old keys kept if a fetch fails,
 * and a 503 with none held.
 */
export function createAccessKeyCache(options: Options = {}): KeyForId & { clear(): void } {
  const keys = createKeySetCache({ ...options, logAs: 'access: the team keys could not be fetched' })
  const keyFor: KeyForId = (
    teamDomain,
    keyId,
  ) => keys(`https://${teamDomain}/cdn-cgi/access/certs`, keyId)
  return Object.assign(keyFor, { clear: () => keys.clear() })
}

/** The cache the middleware uses. */
export const accessKeys = createAccessKeyCache()
