import { clearedSessionCookie } from '#functions/_shared/auth/sessionCookie.ts'
import { endAllSessions } from '#functions/_shared/auth/sessions.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'
import { DELETE_ALL_SUBSCRIPTIONS_SQL } from '#functions/_shared/push/pushSql.ts'

/**
 * `POST /api/auth/sign-out-everywhere`: ends every session of the person, this one included, and forgets every device's
 * push subscription, in one batch. Each device is told `Keel-Session-Ended` the next time it reaches the server and drops
 * what it kept. No sign-in is removed: that takes the first sign-in, in Settings. A POST and never a link.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env, data } = context
  // The middleware let a live session in, and a session always names its person.
  const userId = data.identity?.userId as number
  await env.DB.batch([
    endAllSessions(env.DB, userId, 'everywhere'),
    env.DB.prepare(DELETE_ALL_SUBSCRIPTIONS_SQL).bind(data.owner),
  ])
  // eslint-disable-next-line no-console
  console.log({ event: 'sign-out-everywhere', user: userId })
  const response = json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  response.headers.append('Set-Cookie', clearedSessionCookie(new URL(request.url).hostname))
  return response
}
