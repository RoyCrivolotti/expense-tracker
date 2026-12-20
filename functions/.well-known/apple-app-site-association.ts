import { appSiteAssociation, iosAppIds } from '#functions/_shared/auth/iosApp.ts'
import { checkFor } from '#functions/_shared/auth/resolveIdentity.ts'
import type { Env } from '#functions/_shared/env.ts'
import { error, json } from '#functions/_shared/http.ts'

/**
 * `GET /.well-known/apple-app-site-association`: the apps that may claim addresses of this host. Apple fixes the path,
 * and its servers fetch it with no credentials, so it answers anyone, the same, and reads no database.
 *
 * It is outside `/api/`, so no middleware runs before it: it looks at the host itself, and is a 404 on any but a host of
 * the app's own sign-in, or while no app is set up. It takes every method, since Pages would answer one it left out with
 * the app's page and a 200.
 */
export const onRequest: PagesFunction<Env> = ({ request, env }) => {
  const isRead = request.method === 'GET' || request.method === 'HEAD'
  const appIds = isRead && checkFor(request, env) === 'session' ? iosAppIds(env) : []
  const response = appIds.length === 0 ? error(404, 'Not found') : json(appSiteAssociation(appIds))
  // A 404 is not kept, so that the file is there from the moment it is set up.
  response.headers.set('cache-control', appIds.length === 0 ? 'no-store' : 'public, max-age=3600')
  response.headers.set('x-content-type-options', 'nosniff')
  return response
}
