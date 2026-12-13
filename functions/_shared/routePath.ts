/** A percent-escape of a character that never needs one: a letter, a digit, `-`, `.`, `_` or `~`. */
const UNRESERVED_ESCAPE = /%(4[1-9a-f]|5[0-9a]|6[1-9a-f]|7[0-9a]|3[0-9]|2d|2e|5f|7e)/gi

/**
 * The path every rule in the API middleware compares, so that no spelling of a route the router would serve gets past
 * one. The Pages router matches routes without regard to case (`/api/Access/request` runs the route of
 * `/api/access/request`), so the path is lowercased. It does not decode escapes today, so `/api/%41ccess` reaches no
 * route; an escaped letter, digit or mark is decoded here all the same, so a rule holds if that ever changes. Other
 * escapes, `%2F` among them, are left as they are, and trailing slashes are dropped.
 */
export function routePath(pathname: string): string {
  return pathname
    .replace(UNRESERVED_ESCAPE, (escape) => String.fromCharCode(parseInt(escape.slice(1), 16)))
    .toLowerCase()
    .replace(/\/+$/, '')
}
