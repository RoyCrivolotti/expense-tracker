import { HttpError } from './http'
import { routePath } from './routePath'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** The one route whose body is a file: a multipart form writes its own boundary, so it has no JSON type to check. */
const MULTIPART_ROUTE = '/api/expenses/attachments'

/**
 * The two addresses Apple posts to, which the rule below would refuse or could come to. Exempt is `POST` on each exact
 * path; its neighbours, and any other method on it, are not.
 *
 * - Apple's answer to a sign-in. Apple requires a form post whenever it is asked for the address, so it arrives as a
 *   form posted from Apple's own site: cross-site and form-encoded. What makes it safe to reach from another site is
 *   the single-use state it checks, not where the request came from.
 * - The App Store's notices, sent by a server that promises neither a header nor a content type. The route reads no
 *   cookie and believes nothing it is sent, so a page on another site gains nothing a script would not have.
 */
const POSTED_BY_APPLE = new Set(['/api/auth/apple/callback', '/api/store/apple/notifications'])

/** `application/json` with or without parameters, in any case. */
function isJson(contentType: string | null): boolean {
  return (contentType ?? '').split(';', 1)[0]?.trim().toLowerCase() === 'application/json'
}

/**
 * Whether the request carries nothing. workerd hands a body-less POST over with a body object of zero length and
 * `Content-Length: 0` (browsers send that header for a POST without a body), so the body object alone does not tell.
 */
function hasNoBody(request: Request): boolean {
  if (request.body === null) return true
  return request.headers.get('content-length') === '0' && !request.headers.has('transfer-encoding')
}

/** What a browser sends for a request the app made to itself, or that the person made by typing the address. */
const OWN_SITE_VALUES = new Set(['same-origin', 'none'])

/**
 * Refuses a write that a page on another origin could have caused. Authentication is the Access cookie, which a browser
 * sends with a form or a `fetch` from any site unless the cookie's SameSite setting says otherwise, and that setting is
 * not something this repo controls or tests. A page on a sibling subdomain is "same-site" to the browser and gets the
 * cookie too, so only `same-origin` and `none` pass: a browser's own `Sec-Fetch-Site` of anything else is a 403. A
 * write that carries a body must also say it is JSON: the types a page can send to another origin without a preflight
 * (`text/plain`, form-urlencoded, multipart) are refused with a 415, and so is a body with no type. A write with no
 * body (a delete, a request for access) needs no type. A client that is not a browser sends no `Sec-Fetch-Site` and is
 * not affected by the first rule.
 */
export function assertWriteIsSameOriginJson(
  request: Request,
  pathname: string,
): void {
  if (SAFE_METHODS.has(request.method)) return
  if (request.method === 'POST' && POSTED_BY_APPLE.has(routePath(pathname))) return
  const site = request.headers.get('sec-fetch-site')
  if (site !== null && !OWN_SITE_VALUES.has(site)) {
    throw new HttpError(403, 'Requests from another origin are refused')
  }
  if (hasNoBody(request) || pathname === MULTIPART_ROUTE) return
  if (!isJson(request.headers.get('content-type'))) {
    throw new HttpError(415, 'The request body must be application/json')
  }
}
