import { clearedSessionCookie, readSessionToken } from '#functions/_shared/auth/sessionCookie.ts'
import { endSession, hashSessionToken } from '#functions/_shared/auth/sessions.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readCappedText } from '#functions/_shared/http.ts'
import { DELETE_SUBSCRIPTION_SQL } from '#functions/_shared/push/pushSql.ts'

const MAX_BODY_BYTES = 256
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The id of this device's push subscription, when the page has one; no body at all is fine. */
async function pushDeviceOf(request: Request): Promise<string | null> {
  const text = await readCappedText(request, MAX_BODY_BYTES)
  if (text === '') return null
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'Invalid JSON body')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => name !== 'pushDevice')
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  if (fields.pushDevice === undefined) return null
  if (typeof fields.pushDevice !== 'string' || !DEVICE_ID.test(fields.pushDevice)) {
    throw new HttpError(400, 'pushDevice must be a push subscription id')
  }
  return fields.pushDevice
}

/**
 * `POST /api/auth/sign-out {pushDevice?}`: ends this session and forgets this device's push subscription, in one batch.
 * The row is marked, not deleted, so the cookie answers `Keel-Session-Ended` wherever it is still held. A signed-in
 * route like any other, so the middleware has already refused a request without a live session. A POST and never a
 * link: a page elsewhere cannot sign anyone out. The device mark stays.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env, data } = context
  const pushDevice = await pushDeviceOf(request)
  // The middleware let this request in on this cookie, so it is there and has a token's shape.
  const tokenHash = await hashSessionToken(readSessionToken(request) as string)
  const statements = [endSession(env.DB, tokenHash, 'signed-out')]
  if (pushDevice !== null) statements.push(env.DB.prepare(DELETE_SUBSCRIPTION_SQL).bind(data.owner, pushDevice))
  await env.DB.batch(statements)
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-out', user: data.identity?.userId })
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', clearedSessionCookie(new URL(request.url).hostname))
  return response
}
