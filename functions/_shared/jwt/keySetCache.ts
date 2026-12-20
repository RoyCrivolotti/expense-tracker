import { HttpError } from '../http'

/** The key a token names in the key set published at `keySetUrl`, or null when the set holds none by that id. */
export type KeyInSet = (
  keySetUrl: string,
  keyId: string,
) => Promise<CryptoKey | null>

/** How long a set's keys are kept before they are fetched again. Providers rotate their keys every few weeks. */
const TTL_MS = 60 * 60 * 1000
/** A token naming a key that is not held may mean a rotation, so the keys are fetched again, but not more often than this. */
const REFETCH_MIN_MS = 60 * 1000

interface Held {
  keys: Map<string, CryptoKey>
  fetchedAt: number
}

export interface KeySetCacheOptions {
  fetch?: typeof fetch
  now?: () => number
  /** The log line when a set cannot be fetched; the error follows it. */
  logAs: string
}

interface Jwk {
  kid?: unknown
  kty?: unknown
  n?: unknown
  e?: unknown
}

async function importKey(jwk: Jwk): Promise<CryptoKey | null> {
  if (jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') return null
  try {
    return await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
  } catch {
    return null
  }
}

async function fetchKeys(
  keySetUrl: string,
  doFetch: typeof fetch,
): Promise<Map<string, CryptoKey>> {
  const response = await doFetch(keySetUrl, {
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`certs answered ${response.status}`)
  const body: unknown = await response.json()
  const published = (body as { keys?: Jwk[] }).keys
  const keys = new Map<string, CryptoKey>()
  for (const jwk of Array.isArray(published) ? published : []) {
    const key = typeof jwk.kid === 'string' ? await importKey(jwk) : null
    if (key && typeof jwk.kid === 'string') keys.set(jwk.kid, key)
  }
  if (keys.size === 0) throw new Error('certs held no usable key')
  return keys
}

/**
 * The signing keys of each key set, kept in memory per isolate and apart per set URL. A set is fetched when none of
 * its keys are held or they are older than `TTL_MS`, and again when a token names a key that is not held (at most once
 * a minute), by one request however many are waiting. If a fetch fails, keys already held go on being used rather than
 * refusing everyone; with none held the request is a 503, since an identity that cannot be checked is not let through.
 */
export function createKeySetCache(options: KeySetCacheOptions): KeyInSet & { clear(): void } {
  const doFetch =
    options.fetch ??
    ((
      input,
      init,
    ) => fetch(input, init))
  const now = options.now ?? Date.now
  const held = new Map<string, Held>()
  const loading = new Map<string, Promise<Held>>()

  async function load(keySetUrl: string): Promise<Held> {
    const pending = loading.get(keySetUrl)
    if (pending) return pending
    const started = (async (): Promise<Held> => {
      const fresh: Held = { keys: await fetchKeys(keySetUrl, doFetch), fetchedAt: now() }
      held.set(keySetUrl, fresh)
      return fresh
    })().finally(() => loading.delete(keySetUrl))
    loading.set(keySetUrl, started)
    return started
  }

  const keyFor: KeyInSet = async (
    keySetUrl,
    keyId,
  ) => {
    const current = held.get(keySetUrl)
    const age = current ? now() - current.fetchedAt : Infinity
    if (current && age < TTL_MS) {
      const key = current.keys.get(keyId)
      if (key || age < REFETCH_MIN_MS) return key ?? null
    }
    try {
      return (await load(keySetUrl)).keys.get(keyId) ?? null
    } catch (error) {
      console.error(options.logAs, error)
      if (current) return current.keys.get(keyId) ?? null
      throw new HttpError(503, 'Cannot check the sign-in right now')
    }
  }
  return Object.assign(keyFor, {
    clear() {
      held.clear()
      loading.clear()
    },
  })
}
