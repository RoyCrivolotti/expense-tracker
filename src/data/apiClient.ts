import { hasChangedHands } from './accountHere'
import { noteWriteResponse } from './writeReceipts'

/** Thrown by `req` on a non-2xx response; `status` lets callers branch on e.g. 409 vs 404. */
export class ApiError extends Error {
  readonly status: number
  /**
   * The JSON the server answered with, for the few routes whose refusal carries more than a message. Not enumerable,
   * so an error still compares and prints as its message and status.
   */
  declare readonly body: unknown

  constructor(
    message: string,
    status: number,
    body?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    Object.defineProperty(this, 'body', { value: body, enumerable: false })
  }
}

/** The server answered and refused the person, so no copy of anyone's data kept on this device is to stand in for it. */
export function isAccessDenied(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403)
}

/**
 * The server answered with a redirect to another page, which is how Cloudflare Access asks for a sign-in: the session
 * has ended, and its sign-in page is on another site. Only a request that asks not to follow redirects sees this
 * (`redirect: 'manual'`). One that follows them fails as it does with no network, since a page's request may not go
 * there. It is not a refusal of the person (`isAccessDenied`): what the device keeps for them stays.
 */
export class SignInWantedError extends Error {
  constructor() {
    super('Not authenticated')
    this.name = 'SignInWantedError'
  }
}

export function isSignInWanted(error: unknown): boolean {
  return error instanceof SignInWantedError
}

/** The server answered and refused the request, so nothing it asked for was saved. Any other failure may have been. */
export function wasRefused(error: unknown): boolean {
  return isSignInWanted(error) || (error instanceof ApiError && error.status >= 400 && error.status < 500)
}

/** What a page that has changed hands may still ask: who is signed in, and to sign in. */
const FOR_ANYONE = /^\/api\/(access\/status$|auth\/)/

/**
 * Every request of the app goes through here. A page whose session is now someone else's sends nothing more: a write, or
 * the next one of a long import, would land in the other person's ledger, and a read would show theirs under this name.
 */
export async function send(
  url: string,
  ...init: [RequestInit?]
): Promise<Response> {
  if (hasChangedHands() && !FOR_ANYONE.test(url)) throw new SignInWantedError()
  return fetch(url, ...init)
}

export async function toApiError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`
  let parsed: unknown
  try {
    const body = (await res.json()) as { error?: string }
    parsed = body
    if (body.error) message = body.error
  } catch {
    /* ignore */
  }
  return new ApiError(message, res.status, parsed)
}

/**
 * The body of an answer that worked. The write's receipt is passed on only once the body has been read: a caller that
 * never got the body never shows the write, and a receipt left waiting for a patch that does not come would be taken
 * for the next write's.
 */
async function answered<T>(res: Response): Promise<T> {
  const body = (await res.json()) as T
  noteWriteResponse(res.headers)
  return body
}

/**
 * Multipart sibling of {@link req}, for the one endpoint whose request body is
 * binary. Deliberately sets no content-type: the browser has to write the
 * multipart boundary itself, and supplying one would corrupt the body.
 */
export async function reqMultipart<T>(
  url: string,
  form: FormData,
): Promise<T> {
  const res = await send(url, { method: 'POST', credentials: 'same-origin', body: form })
  if (!res.ok) throw await toApiError(res)
  return answered<T>(res)
}

/** Shared JSON fetch wrapper for expense + access API clients. */
export async function req<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await send(url, {
    credentials: 'same-origin',
    headers: { accept: 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  if (res.type === 'opaqueredirect') throw new SignInWantedError()
  if (!res.ok) throw await toApiError(res)
  return answered<T>(res)
}

/** `req` for a write that may be sent as the page closes: the browser finishes it after the page is gone. */
export const reqKept = <T>(
  url: string,
  init: RequestInit,
): Promise<T> => req<T>(url, { ...init, keepalive: true })
