import { SIGN_IN_PARAM } from '#src/sw/shellNavigation.ts'

/**
 * Goes to `to` (where the person is, unless told otherwise) as a navigation made in order to sign in: the address
 * carries a mark the service worker reads, so that it waits for the network, which Access answers with its sign-in
 * page, for as long as that takes. An ordinary load is answered by the saved shell after a few seconds, and on a
 * connection slower than that it would never reach the sign-in page. Access sends the person back to the same address.
 */
export function goSignIn(to: string = window.location.href): void {
  const address = new URL(to, window.location.href)
  address.searchParams.set(SIGN_IN_PARAM, '1')
  window.location.assign(address.href)
}

/**
 * Takes the mark off the address the app was opened at, without a navigation and without a new entry in the history:
 * it has done its work by the time the app runs, and left there it would make every later reload wait without limit.
 */
export function forgetSignInMark(): void {
  const address = new URL(window.location.href)
  if (!address.searchParams.has(SIGN_IN_PARAM)) return
  address.searchParams.delete(SIGN_IN_PARAM)
  window.history.replaceState(window.history.state, '', `${address.pathname}${address.search}${address.hash}`)
}
