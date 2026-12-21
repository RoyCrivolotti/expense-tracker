/**
 * A request on a host of the app's own sign-in, through the real middleware, carrying a session cookie and no Access
 * header. The session rows are made by the test (`createSession` with a chosen moment, or SQL for odd states): no
 * sign-in route is needed to reach every route as a signed-in person.
 */
import type { Env } from '../env'
import { createD1ExpenseRepository } from '../adapters/d1ExpenseRepository'
import { sessionCookieName } from '../auth/sessionCookie'
import type { Handler } from './expenseWorld'
import { invokeExpenseApiRoute } from './invokeExpenseApiRoute'

/** The session host the tests use. A real one comes from `SESSION_HOSTS` and is never in the repo. */
export const SESSION_HOST = 'keel.example'

export interface SessionCall {
  /** Path from the origin, such as `/api/expenses/reference`. */
  path: string
  method?: string
  /** The cookie's value; null or omitted sends no cookie. */
  token?: string | null
  host?: string
  body?: unknown
  /** A body sent as it is, such as a form; its type goes in `headers`. */
  rawBody?: BodyInit
  params?: Record<string, string>
  headers?: Record<string, string>
}

/** A key for the free month's notes that says what it is; a real one is a secret and never in the repo. */
export const TEST_NOTE_KEY = 'test-only-free-month-note-key-not-a-secret'

/** `SESSION_HOSTS` set to the test host, and the free month's key, on top of `env`. */
export function withSessionHost(env: Env): Env {
  return { ...env, SESSION_HOSTS: SESSION_HOST, FREE_MONTH_NOTE_KEY: TEST_NOTE_KEY }
}

export function invokeAsSession(
  handler: Handler,
  env: Env,
  call: SessionCall,
): Promise<Response> {
  const host = call.host ?? SESSION_HOST
  const headers = { ...call.headers }
  if (call.token != null) headers.cookie = `${sessionCookieName(host)}=${call.token}`
  return invokeExpenseApiRoute({
    handler,
    repo: createD1ExpenseRepository(env),
    env,
    url: `https://${host}${call.path}`,
    method: call.method ?? 'GET',
    email: false,
    host: 'as-given',
    extraHeaders: headers,
    ...(call.body !== undefined ? { body: call.body } : {}),
    ...(call.rawBody !== undefined ? { rawBody: call.rawBody } : {}),
    ...(call.params ? { params: call.params } : {}),
  })
}
