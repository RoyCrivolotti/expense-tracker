import { HttpError } from '#functions/_shared/http.ts'
import { PROVIDER_LABEL, type SignInProvider } from './providerSettings'

/** How long one call may take, its answer's body included, before the person is told the provider did not answer. */
export const PROVIDER_TIMEOUT_MS = 5_000

type Outcome = 'ok' | 'rejected' | 'unavailable' | 'timeout' | 'malformed'

/**
 * The one line per call. Only these labels go in: never the code, verifier, secret, token or anything the provider
 * answered, since its error text can quote what it was sent.
 */
export interface ProviderCallLine {
  event: 'sign-in-provider'
  provider: SignInProvider
  call: 'token' | 'revoke'
  outcome: Outcome
  /** The provider's HTTP status, or 0 when there was none. */
  status: number
  ms: number
}

export interface PostDeps {
  fetch?: typeof fetch
  now?: () => number
  log?: (line: ProviderCallLine) => void
}

export interface Call<T> {
  provider: SignInProvider
  call: ProviderCallLine['call']
  url: string
  form: Record<string, string>
  /** What the caller needs from a 2xx body, or null when the body does not hold it. */
  read: (body: string) => T | null
  /** The error for a 4xx: the provider understood the request and refused it. */
  refused: HttpError
}

function unreachable(provider: SignInProvider): HttpError {
  return new HttpError(503, `Could not reach ${PROVIDER_LABEL[provider]}`)
}

/** A form POST to a provider, cut off at five seconds, logged once without anything sent or answered. */
export async function postForm<T>(
  call: Call<T>,
  deps: PostDeps,
): Promise<T> {
  const doFetch =
    deps.fetch ??
    ((
      input,
      init,
    ) => fetch(input, init))
  const now = deps.now ?? Date.now
  // eslint-disable-next-line no-console
  const log = deps.log ?? ((line: ProviderCallLine) => console.log(line))
  const started = now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS)
  let status = 0
  let outcome: Outcome
  let value: T | null = null
  try {
    const response = await doFetch(call.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(call.form),
      signal: controller.signal,
      // The providers do not redirect these calls, and following one would send the code and secret wherever it points.
      // The Workers runtime refuses `'error'` here, so a 3xx comes back as an answer and is refused below as `rejected`.
      redirect: 'manual',
    })
    status = response.status
    const body = await response.text()
    if (response.status >= 500) outcome = 'unavailable'
    else if (!response.ok) outcome = 'rejected'
    else {
      value = call.read(body)
      outcome = value === null ? 'malformed' : 'ok'
    }
  } catch {
    // The error itself is dropped: a network error's message can quote the request.
    outcome = controller.signal.aborted ? 'timeout' : 'unavailable'
  } finally {
    clearTimeout(timer)
  }
  log({ event: 'sign-in-provider', provider: call.provider, call: call.call, outcome, status, ms: now() - started })
  if (outcome === 'rejected') throw call.refused
  if (outcome !== 'ok') throw unreachable(call.provider)
  return value as T
}
