import { REQUEST_KEY_HEADER } from '../domain/data/requestKey'
import { accountHere, hasChangedHands } from './accountHere'
import { noteEndedWhy } from './endedWhy'
import { leftAs } from './leaving'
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

/**
 * The server answered and refused the person, so no copy of anyone's data kept on this device is to stand in for it. A
 * session that was ended on purpose is one of these; one that ran out is not (`SignInWantedError`).
 */
export function isAccessDenied(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403)
}

/**
 * The session has ended by itself and the person has to sign in again. It is not a refusal of the person
 * (`isAccessDenied`): what the device keeps for them stays. Cloudflare Access says so with a redirect to its sign-in
 * page, which is on another site. Only a request that asks not to follow redirects sees this (`redirect: 'manual'`). One
 * that follows them fails as it does with no network, since a page's request may not go there. The app's own sign-in
 * says so to any request, with a marked 401 (`RAN_OUT`).
 */
export class SignInWantedError extends Error {
  /** True when the app's own sign-in said so, and not Cloudflare Access: the page then has a sign-in screen to show. */
  readonly own: boolean
  constructor(
    own = false,
    message = 'Not authenticated',
  ) {
    super(message)
    this.name = 'SignInWantedError'
    this.own = own
  }
}

/**
 * The app's own sign-in refused the request because the session was ended on purpose (`ENDED`). A refusal like any other
 * 401, but one that only a host with a sign-in screen sends, whether or not this browser still knows who was signed in.
 */
export class SessionEndedError extends ApiError {}

/**
 * What a change that was refused because the session had ended says. The gate says it too, over whatever is open and with
 * the way to sign in again (`onSaveUnsigned`).
 */
export const NOT_SAVED = 'Not saved: your sign-in has ended.'

/** The same of one that was sent before and got no answer then. The refusal says nothing of that sending. */
export const STILL_UNSURE = 'Your sign-in has ended.\nThis may already be saved.'

/** The keys (`requestKey.ts`) of the requests that were sent and got no answer, so what they asked for may be saved. */
const keysInDoubt = new Set<string>()
export const keyInDoubt = (key: string | null | undefined): boolean => keysInDoubt.has(key ?? '')
export const noteKeyInDoubt = (
  key: string,
  inDoubt: boolean,
): unknown => (inDoubt ? keysInDoubt.add(key) : keysInDoubt.delete(key))

/**
 * What a change refused for want of a subscription says where nobody says more. It is never shown: the subscription's
 * line says why, over whatever is open, with the way to subscribe.
 */
export const NOT_SAVED_UNSUBSCRIBED = 'Not saved: this needs a subscription.'

/** The refusal of a change the page knew the server would refuse, as the server's own would read. */
export const notSubscribed = (): ApiError => new ApiError(NOT_SAVED_UNSUBSCRIBED, 402)

/** A change that was not saved for a reason said over the form already: the sign-in ended, or there is no subscription. */
export const isNotSaved = (error: unknown): boolean =>
  (error instanceof SignInWantedError && error.message === NOT_SAVED) ||
  (error instanceof ApiError && error.status === 402)

export function isSignInWanted(error: unknown): boolean {
  return error instanceof SignInWantedError
}

/** The app's own sign-in said that the session is over, by itself or on purpose, so there is a sign-in screen to show. */
export const isOwnSignInWanted = (error: unknown): boolean =>
  error instanceof SessionEndedError || (error instanceof SignInWantedError && error.own)

/** The server answered and refused the request, so nothing it asked for was saved. Any other failure may have been. */
export function wasRefused(error: unknown): boolean {
  return isSignInWanted(error) || (error instanceof ApiError && error.status >= 400 && error.status < 500)
}

/**
 * What a 401 of the app's own sign-in says of the session (`functions/_shared/auth/resolveIdentity.ts`): it ran out, or
 * it was ended on purpose. A 401 with neither is a refusal, as every one is at the old address.
 */
const RAN_OUT = 'Keel-Session'
const ENDED = 'Keel-Session-Ended'

/** A call for each event that every request can bring, whatever it asked for. */
function announcer<Said extends string | void = void>() {
  const listeners = new Set<(said: Said) => void>()
  return {
    tell: (said: Said) => listeners.forEach((listener) => listener(said)),
    /** Returns the call that stops `listener`. */
    listen: (listener: (said: Said) => void): (() => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const sessionEnded = announcer()
const writeBarred = announcer()
const saveUnsigned = announcer<typeof NOT_SAVED | typeof STILL_UNSURE>()
const saveTaken = announcer()

/**
 * Told when the server says the session was ended on purpose, whatever was asked of it: what this browser keeps goes the
 * first time it hears, and not at the next start.
 */
export const onSessionEnded = sessionEnded.listen

/** Told when a write is answered 402: the account may read and may not write (docs/SIGN-IN.md, "Who may write"). */
export const onWriteBarred = writeBarred.listen

/** Told when a change is refused because the session ran out, on the app's own sign-in, with what there is to say of it. */
export const onSaveUnsigned = saveUnsigned.listen

/** Told when the server has taken a change, which only a live session can make. */
export const onSaveTaken = saveTaken.listen

const markOf = (res: Response): string | null => (res.status === 401 ? res.headers.get('www-authenticate') : null)

/** The question of who is signed in, whose answer settles a sign-out or a deletion that nobody heard the end of. */
const isStatus = (url: string): boolean => /^\/api\/access\/status(\?|$)/.test(url)

/**
 * Passes on what a response that failed says of more than its own request. That the session was ended counts only while
 * the session is the one the request was sent on (`asked`): an answer that took so long that someone else has signed in
 * since is about the person before them. And what the browser keeps is dropped only where it knows whose it is: one that
 * has lost its note is told nothing here, and the refusal itself leads to the sign-in screen (`SessionEndedError`).
 *
 * A session that is not there counts as ended too when this browser had asked for that (`leaving.ts`).
 */
function noteRefusal(
  url: string,
  res: Response,
  asked: string | null,
): void {
  const left = markOf(res) === RAN_OUT && isStatus(url) && accountHere() === asked ? leftAs() : null
  if (left) {
    sessionEnded.tell()
    noteEndedWhy(left)
  }
  if (markOf(res) === ENDED && accountHere() === asked) {
    // Told first and at once; the word of why follows from the body, for the screen that is shown next.
    const body = res.clone().json() as Promise<{ code?: unknown } | null>
    if (asked !== null) sessionEnded.tell()
    void body.then(
      (sent) => noteEndedWhy(sent?.code),
      () => noteEndedWhy(null),
    )
  }
  if (res.status === 402) writeBarred.tell()
}

/**
 * What a page that has changed hands may still ask: who is signed in, and to sign in. Not to sign out, nor to start a
 * ledger and accept the terms by it: it is not its session.
 */
const FOR_ANYONE = /^\/api\/(access\/status(\?|$)|auth\/(?!sign-out|welcome))/

/** A change to what the person keeps. Signing in or out is none, and says itself what became of it. */
const isSave = (
  url: string,
  init: RequestInit | undefined,
): boolean => (init?.method ?? 'GET') !== 'GET' && !url.startsWith('/api/auth/')

/**
 * Every request of the app goes through here. A page whose session is now someone else's sends nothing more: a write, or
 * the next one of a long import, would land in the other person's ledger, and a read would show theirs under this name.
 */
export async function send(
  url: string,
  ...init: [RequestInit?]
): Promise<Response> {
  if (hasChangedHands() && !FOR_ANYONE.test(url)) throw new SignInWantedError()
  const asked = accountHere()
  const res = await fetch(url, ...init)
  if (res.ok) {
    if (isSave(url, init[0])) saveTaken.tell()
    return res
  }
  noteRefusal(url, res, asked)
  if (markOf(res) === RAN_OUT && isSave(url, init[0])) {
    unsaved.add(res)
    saveUnsigned.tell(keyInDoubt(new Headers(init[0]?.headers).get(REQUEST_KEY_HEADER)) ? STILL_UNSURE : NOT_SAVED)
  }
  return res
}

/** The answers to changes that the end of the session kept from being saved. */
const unsaved = new WeakSet<Response>()

export async function toApiError(res: Response): Promise<ApiError | SignInWantedError> {
  if (markOf(res) === RAN_OUT) return new SignInWantedError(true, unsaved.has(res) ? NOT_SAVED : undefined)
  let message = `Request failed (${res.status})`
  let parsed: unknown
  try {
    const body = (await res.json()) as { error?: string }
    parsed = body
    if (body.error) message = body.error
  } catch {
    /* ignore */
  }
  if (res.status === 402) message = NOT_SAVED_UNSUBSCRIBED
  return new (markOf(res) === ENDED ? SessionEndedError : ApiError)(message, res.status, parsed)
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

/** A POST of `body` that the server does once however often it comes (`requestKey.ts`). */
export const keyed = (
  key: string,
  body: unknown,
): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', [REQUEST_KEY_HEADER]: key },
  body: JSON.stringify(body),
})

/** `req` for a write that may be sent as the page closes: the browser finishes it after the page is gone. */
export const reqKept = <T>(
  url: string,
  init: RequestInit,
): Promise<T> => req<T>(url, { ...init, keepalive: true })
