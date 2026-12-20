/**
 * The key a browser gives a request that adds rows, so that the server can tell a second sending of it from a new one.
 * A browser may send a request again by itself when its connection drops before the answer, and the page that asked is
 * not told. Chromium does so for a POST too, over HTTP/1.1 and HTTP/2, and Safari's engine does when an HTTP/2 server
 * refuses the stream or goes away. The second sending carries the same headers, so a key made once per request is the
 * same in both, and a request the person makes again has a key of its own.
 */
export const REQUEST_KEY_HEADER = 'idempotency-key'

const REQUEST_KEY = /^[A-Za-z0-9_-]{16,64}$/

/** 128 random bits. Not `crypto.randomUUID`, which a page served over plain http on a local network does not have. */
export function newRequestKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The key a request carries: undefined when it has none, as from a page from before there were any, null when it is no key. */
export function readRequestKey(headers: Pick<Headers, 'get'>): string | undefined | null {
  const key = headers.get(REQUEST_KEY_HEADER)
  if (key === null) return undefined
  return REQUEST_KEY.test(key) ? key : null
}
