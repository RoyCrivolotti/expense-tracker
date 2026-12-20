import { appleRequestToken } from './appleRequestToken'
import type { AppleKeyIdentity } from './appleRequestToken'
import { AppleApiError } from './appleStoreApi'
import type { AppleEnvironment, AppleErrorKind } from './appleStoreApi'

export const APPLE_HOSTS: Record<AppleEnvironment, string> = {
  Production: 'https://api.storekit.apple.com',
  Sandbox: 'https://api.storekit-sandbox.apple.com',
}

/** Apple's code for "transaction id not found", the one answer that means the purchase is not in that environment. */
export const TRANSACTION_ID_NOT_FOUND = 4040010

/**
 * The 404s Apple's error list files under "Errors to retry": account (4040002), app (4040004) and original transaction
 * (4040006) not found, "but you can try again".
 */
const RETRYABLE_NOT_FOUND = new Set([4040002, 4040004, 4040006])

/** How long one call to Apple may take before the caller is answered "try again". */
export const APPLE_TIMEOUT_MS = 5_000

export type AppleCallName =
  | 'getTransactionInfo'
  | 'getAllSubscriptionStatuses'
  | 'getTransactionHistory'
  | 'getNotificationHistory'
  | 'requestTestNotification'
  | 'setAppAccountToken'

/**
 * The one line per call to Apple. Only these labels go in: never the token, the key, the transaction id or anything
 * Apple answered, since a log is not covered by the app's own access rules.
 */
export interface AppleLogLine {
  event: 'apple-api'
  call: AppleCallName
  environment: AppleEnvironment
  outcome: 'ok' | AppleErrorKind
  /** Apple's HTTP status, or 0 when there was none. */
  status: number
  errorCode: number | null
  ms: number
}

export type AppleLogger = (line: AppleLogLine) => void

// eslint-disable-next-line no-console
export const consoleAppleLogger: AppleLogger = (line) => console.log(line)

export interface AppleTransportDeps {
  fetch: typeof fetch
  now: () => number
  log?: AppleLogger
  timeoutMs?: number
}

export interface AppleRequest {
  name: AppleCallName
  environment: AppleEnvironment
  method: 'GET' | 'POST' | 'PUT'
  path: string
  body?: object
}

/** Sends one signed request and answers Apple's body, or throws an `AppleApiError`. */
export type AppleTransport = (request: AppleRequest) => Promise<string>

function errorCodeOf(body: string): number | null {
  try {
    const code: unknown = (JSON.parse(body) as { errorCode?: unknown }).errorCode
    return typeof code === 'number' && Number.isSafeInteger(code) ? code : null
  } catch {
    return null
  }
}

function kindOf(
  status: number,
  errorCode: number | null,
): AppleErrorKind {
  if (status === 401) return 'unauthorized'
  if (status === 404 && errorCode === TRANSACTION_ID_NOT_FOUND) return 'not_found'
  if (status === 404 && errorCode !== null && RETRYABLE_NOT_FOUND.has(errorCode)) return 'unavailable'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'unavailable'
  return 'rejected'
}

/** Apple's `Retry-After` on a 429 is a UNIX time in milliseconds. */
function retryAtOf(response: Response): number | null {
  const value = Number(response.headers.get('Retry-After'))
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

async function send(
  request: AppleRequest,
  token: string,
  deps: AppleTransportDeps,
): Promise<{ response: Response; body: string } | { failed: 'timeout' | 'unavailable' }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? APPLE_TIMEOUT_MS)
  try {
    const response = await deps.fetch(`${APPLE_HOSTS[request.environment]}${request.path}`, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      signal: controller.signal,
      // Apple does not redirect these calls, and following one would send the bearer token wherever it points. The
      // Workers runtime refuses `'error'` here, so a 3xx comes back as an answer, which `kindOf` reads as `rejected`.
      redirect: 'manual',
    })
    return { response, body: await response.text() }
  } catch {
    // The error itself is dropped: a network error's message can quote the URL or the request.
    return { failed: controller.signal.aborted ? 'timeout' : 'unavailable' }
  } finally {
    clearTimeout(timer)
  }
}

export function appleTransport(
  key: CryptoKey,
  identity: AppleKeyIdentity,
  deps: AppleTransportDeps,
): AppleTransport {
  const log = deps.log ?? consoleAppleLogger
  return async (request) => {
    if (!Object.hasOwn(APPLE_HOSTS, request.environment)) throw new TypeError('Not an Apple environment')
    const started = deps.now()
    const token = await appleRequestToken(key, identity, started)
    const sent = await send(request, token, deps)
    const status = 'failed' in sent ? 0 : sent.response.status
    const errorCode = 'failed' in sent || sent.response.ok ? null : errorCodeOf(sent.body)
    let outcome: AppleLogLine['outcome'] = 'ok'
    if ('failed' in sent) outcome = sent.failed
    else if (!sent.response.ok) outcome = kindOf(status, errorCode)
    log({
      event: 'apple-api',
      call: request.name,
      environment: request.environment,
      outcome,
      status,
      errorCode,
      ms: deps.now() - started,
    })
    if ('failed' in sent) throw new AppleApiError(sent.failed, 0)
    if (outcome !== 'ok') {
      const retryAt = outcome === 'rate_limited' ? retryAtOf(sent.response) : null
      throw new AppleApiError(outcome, status, errorCode, retryAt)
    }
    return sent.body
  }
}

/** Apple's answer as parsed JSON, or `malformed`. What shape it has is for the reader of that answer to check. */
export function parsedAnswer(body: string): unknown {
  try {
    return JSON.parse(body) as unknown
  } catch {
    throw new AppleApiError('malformed', 200)
  }
}
