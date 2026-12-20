import publicPages from '#config/public-pages.json'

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
 * What the address of a navigation made in order to sign in carries (`src/ui/access/signInAddress.ts`). The two rules
 * below spell it out again: `generateSW`, which the tests of the worker's check use, writes a rule into a worker as its
 * own text.
 */
export const SIGN_IN_PARAM = 'sign-in'

/** The public pages (docs/PUBLIC-PAGES.md), at each of the addresses Pages gives one. */
export const PUBLIC_PAGE = new RegExp(`^/(${publicPages.map((page) => page.name).join('|')})(\\.html|/)?$`, 'i')

interface Navigation {
  request: { mode: string }
  url: { pathname: string; search?: string }
}

/**
 * Which navigations the service worker answers with a time limit: the app's own pages, with the network first and the
 * precached shell when the network fails or has not answered in time (`sw.ts`).
 *
 * A page is a navigation, and so is an API URL opened in a tab (a receipt, an export), and the Access endpoints are
 * navigations too. Those are left to the browser: an offline receipt is an error and not the shell, and Access must
 * answer for itself. So is anything under `/.well-known/`, which the server answers for others to read (which iPhone
 * apps may claim Keel's addresses), never with a page of the app. So are the privacy policy, the terms and the support
 * page, which are files of their own: the app in their place, on a slow connection, would read as if they did not exist. A
 * navigation made to sign in is not one of these either (`isSignInNavigation`).
 */
export const isShellNavigation = ({ request, url }: Navigation): boolean =>
  request.mode === 'navigate' &&
  !/^\/(api|cdn-cgi|\.well-known)\//.test(url.pathname) &&
  !PUBLIC_PAGE.test(url.pathname) &&
  !/[?&]sign-in(=|&|$)/.test(url.search ?? '')

/**
 * A navigation to one of the app's pages that the person made in order to sign in. The network is given all the time
 * it takes, since only it can answer with the sign-in page: the shell after a few seconds would open the app on the
 * same saved copy, with the same button, for as long as the connection is that slow. The shell still answers when the
 * network fails outright, so that with no network the app opens as it does from a launch.
 */
export const isSignInNavigation = ({ request, url }: Navigation): boolean =>
  request.mode === 'navigate' &&
  !/^\/(api|cdn-cgi|\.well-known)\//.test(url.pathname) &&
  !PUBLIC_PAGE.test(url.pathname) &&
  /[?&]sign-in(=|&|$)/.test(url.search ?? '')
