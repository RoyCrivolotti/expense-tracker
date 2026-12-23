import { iosAppIds } from '#functions/_shared/auth/iosApp.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { error } from '#functions/_shared/http.ts'

/** Keel's mark, as the public pages draw it. */
const MARK =
  '<svg viewBox="0 0 100 100" aria-hidden="true">' +
  '<path class="egg" d="M50 16 C63 16 71 34 71 46 C71 59 62 67 50 67 C38 67 29 59 29 46 C29 34 37 16 50 16 Z"/>' +
  '<path class="gap" d="M15 56 A35 28 0 0 0 85 56"/><path class="nest" d="M15 56 A35 28 0 0 0 85 56"/></svg>'

/**
 * The same for everyone. It looks like the public pages, from their own stylesheet and font on this host, and has no
 * script, so the policy lets nothing else load or run.
 */
const PAGE =
  '<!doctype html><html lang="en"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
  '<meta name="color-scheme" content="light dark"><title>Keel</title>' +
  '<link rel="stylesheet" href="/pages/page.css">' +
  `<header><p class="name">${MARK}Keel</p></header><main><p>Go back to the Keel app.</p></main></html>`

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
      'content-security-policy':
        "default-src 'none'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    },
  })
}
