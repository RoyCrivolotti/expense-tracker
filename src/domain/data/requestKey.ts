/**
 * The key a page gives a request that adds something, so that the server can tell another sending of it from a new one.
 * A browser may send a request again by itself when its connection drops before the answer, and the page that asked is
 * not told: Chromium does so for a POST too. The page itself asks again when it got no answer, and so does the person.
 */
export const REQUEST_KEY_HEADER = 'idempotency-key'

/** The `code` of the 409 for a key that has already saved something else. Its `saved` holds what was saved. */
export const SAVED_DIFFERENTLY = 'saved-differently'

/**
 * A key nobody can guess: 128 random bits, in hex. `crypto.randomUUID` would do, but a page has it only on https or
 * localhost, and the app is also opened from a phone at a local address.
 */
export const newRequestKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')

const REQUEST_KEY = /^[A-Za-z0-9_-]{16,64}$/

/** Undefined when the request has no key, as from a page from before there were any, and null when it is no key. */
export function readRequestKey(headers: Pick<Headers, 'get'>): string | undefined | null {
  const key = headers.get(REQUEST_KEY_HEADER)
  if (key === null) return undefined
  return REQUEST_KEY.test(key) ? key : null
}
