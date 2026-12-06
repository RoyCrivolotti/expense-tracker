/** The page every route of the app is. It is precached with the assets it names, and is only ever the fallback. */
export const SHELL_URL = '/index.html'

/**
 * How long a navigation waits for the network before the precached shell answers it. A connection that accepts a
 * request and never answers (a train, a Wi-Fi that wants a sign-in first) would otherwise hold the launch until the
 * browser gives up, which takes a minute or more. A healthy phone connection answers a page in well under a second
 * and a poor one in two or three, so four seconds leaves the network every fair chance to be first.
 */
export const NAVIGATION_ANSWER_SECONDS = 4

/**
 * Which navigations the service worker answers: the app's own pages, with the network first and the precached shell
 * when the network fails or has not answered in time (`sw.ts`).
 *
 * A page is a navigation, and so is an API URL opened in a tab (a receipt, an export), and the Access endpoints are
 * navigations too. Those are left to the browser: an offline receipt is an error and not the shell, and Access must
 * answer for itself.
 */
export const isShellNavigation = ({
  request,
  url,
}: {
  request: { mode: string }
  url: { pathname: string }
}): boolean => request.mode === 'navigate' && !/^\/(api|cdn-cgi)\//.test(url.pathname)
