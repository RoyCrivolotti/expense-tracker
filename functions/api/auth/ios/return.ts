import { iosAppIds } from '#functions/_shared/auth/iosApp.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { error } from '#functions/_shared/http.ts'

/** The same for everyone. No script or style, so that it can be sent with a policy that allows none. */
const PAGE =
  '<!doctype html><html lang="en"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">' +
  '<title>Keel</title><p>Go back to the Keel app.</p></html>'

/**
 * `GET /api/auth/ios/return`: where a sign-in of the iPhone app ends. The app's sign-in sheet closes as it gets here and
 * hands the address to the app, so this is seen only where no app took it: the app is not associated with the host, or
 * the provider's page was opened in a browser, as when someone is sent the address of a sign-in somebody else started.
 * It reads nothing of the request, the hand-over in the address included, and writes nothing: whoever started the trip
 * still holds the only verifier that hand-over works with. A 404 while no app is set up (`IOS_APP_IDS`).
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = ({ env }) => {
  if (iosAppIds(env).length === 0) return error(404, 'Not found')
  return new Response(PAGE, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    },
  })
}
