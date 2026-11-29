import type { EventContext } from '@cloudflare/workers-types'
import type { Env, ExpensesData } from '../env'
import type { ExpenseRepository } from '#src/domain/ports/expenseRepository.ts'
import { createD1AccessRepository } from '../adapters/d1AccessRepository'
import { createD1ExpenseRepository } from '../adapters/d1ExpenseRepository'
import { onRequest as authMiddleware } from '#functions/api/_middleware.ts'
import { requestUrl, type HostChoice } from './localHost'

type RouteHandler = PagesFunction<Env, string, ExpensesData>
type HandlerContext = EventContext<Env, string, ExpensesData>

export interface InvokeExpenseApiOptions {
  handler: RouteHandler
  repo: ExpenseRepository
  env: Env
  url: string
  method?: string
  body?: unknown
  params?: Record<string, string>
  /** Bypasses the JSON path, for the upload route's multipart body. */
  rawBody?: BodyInit
  /** Extra request headers, e.g. if-none-match for a conditional GET. */
  extraHeaders?: Record<string, string>
  /** Omit header when false; defaults to owner@example.com. */
  email?: string | false
  /** `as-given` keeps the URL's own host instead of moving the request to localhost. */
  host?: HostChoice
}

function handlerContext(
  request: Request,
  env: Env,
  params: Record<string, string>,
  data: ExpensesData,
  next: HandlerContext['next'],
  functionPath: string,
): HandlerContext {
  return {
    request,
    env,
    params,
    data,
    functionPath,
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
    next,
  } as unknown as HandlerContext
}

/** Run an expense route through auth middleware with an injected in-memory repository. */
export async function invokeExpenseApiRoute(options: InvokeExpenseApiOptions): Promise<Response> {
  const headers = new Headers()
  if (options.email !== false) {
    headers.set('Cf-Access-Authenticated-User-Email', options.email ?? 'owner@example.com')
  }
  for (const [key, value] of Object.entries(options.extraHeaders ?? {})) headers.set(key, value)
  const init: RequestInit = { method: options.method ?? 'GET', headers }
  if (options.rawBody !== undefined) {
    // No content-type: FormData sets its own multipart boundary.
    init.body = options.rawBody
  } else if (options.body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(options.body)
  }
  const request = new Request(requestUrl(options.url, options.host), init)
  const env = options.env
  const data: ExpensesData = {
    owner: '',
    authenticatedEmail: '',
    accessRepo: createD1AccessRepository(env),
    repo: createD1ExpenseRepository(env),
  }
  const params = options.params ?? {}
  const pathname = new URL(options.url).pathname
  const routeNext: HandlerContext['next'] = () => {
    data.repo = options.repo
    return Promise.resolve(
      options.handler(
        handlerContext(
          request,
          env,
          params,
          data,
          () => Promise.resolve(new Response(null, { status: 404 })),
          pathname,
        ),
      ),
    )
  }
  return authMiddleware(handlerContext(request, env, params, data, routeNext, pathname))
}
