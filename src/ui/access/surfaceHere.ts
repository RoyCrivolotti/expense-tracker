/**
 * Whether this browser is on a computer, which other people may use after the person (7 days unused, then they are signed
 * out and the saved copy goes), or on a phone or tablet, which is theirs (60 days).
 *
 * A page cannot know, so it goes by what the browser says it runs on, and never by the width of the window or by touch
 * alone: a narrow window, a touch screen on a Windows computer and an app installed from a desktop browser are all still
 * a computer. An iPad says that it is a Mac. It is told apart by a touch screen that is also its main pointer, or, when a
 * trackpad is, by `navigator.standalone`, which is true only in an app on its Home Screen. A Mac with a touch screen
 * still has a mouse or a trackpad for its main pointer.
 *
 * Anything else counts as a computer, an Android phone that asks for the desktop site and an iPad in Safari with a
 * trackpad among them. Taken wrongly for a computer, someone signs in again after a week and their copy is saved anew;
 * taken wrongly for a phone, a computer others use would keep the copy for as long as its browser does.
 */
export type SurfaceHere = 'web' | 'computer'

const PHONE_OR_TABLET = /Android|iPhone|iPad|iPod|Mobile/

export function surfaceHere(
  browser: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { standalone?: boolean } = window.navigator,
  matches: (query: string) => boolean = (query) => window.matchMedia(query).matches,
): SurfaceHere {
  const { userAgent, maxTouchPoints, standalone } = browser
  if (PHONE_OR_TABLET.test(userAgent)) return 'web'
  const iPad =
    /Macintosh/.test(userAgent) && maxTouchPoints > 1 && (standalone === true || matches('(pointer: coarse)'))
  return iPad ? 'web' : 'computer'
}
