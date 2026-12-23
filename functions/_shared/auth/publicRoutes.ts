/**
 * The routes of a session host that answer someone who is not signed in: what it takes to sign in, and the one address
 * the App Store posts its notices to, which no person is behind. Every other route there needs a live session before it
 * runs. Each entry is an exact method and path (compared as `routePath` gives it), with why. A route that acts on a
 * signed-in person's account, such as anything under `/api/account/`, never belongs here, and nor does one that
 * believes what it is sent: a test reads this list to hold that nothing is added unseen.
 *
 * `routePath` decodes escaped letters and the router does not, so `/api/auth/apple/%63allback` counts as public here and
 * then reaches no function. That holds only while no catch-all route (`[[path]].ts`) exists under `/api/auth/` or
 * `/api/store/`.
 */
export const PUBLIC_ROUTES: readonly { method: string; path: string; why: string }[] = [
  { method: 'GET', path: '/api/auth/ways', why: 'which sign-in buttons to draw, before anyone is signed in' },
  { method: 'POST', path: '/api/auth/start', why: 'starting a sign-in; the only mode it takes is signing in' },
  { method: 'GET', path: '/api/auth/google/callback', why: "Google's answer, by redirect" },
  { method: 'POST', path: '/api/auth/apple/callback', why: "Apple's answer, a form posted from Apple's site" },
  {
    method: 'GET',
    path: '/api/auth/ios/return',
    why: 'where a sign-in of the iPhone app ends: a page that never varies',
  },
  { method: 'POST', path: '/api/auth/redeem', why: 'turning the hand-over a sign-in ended with into a session' },
  { method: 'POST', path: '/api/auth/dev', why: 'the test sign-in, a 404 unless the host is local (devSignIn.ts)' },
  {
    method: 'POST',
    path: '/api/auth/review',
    why: "Apple's reviewer, with a code: a 404 while none is set (reviewSignIn.ts)",
  },
  {
    method: 'POST',
    path: '/api/store/apple/notifications',
    why: "the App Store's notices: a reason to ask Apple about a subscription already held, never believed",
  },
]

export function isPublicRoute(
  method: string,
  path: string,
): boolean {
  return PUBLIC_ROUTES.some((route) => route.method === method && route.path === path)
}
