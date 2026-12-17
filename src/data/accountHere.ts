/**
 * The account this browser is signed in to, on a host of the app's own sign-in. Every tab of the browser shares one
 * session, and a page cannot read its cookie, so the last answer that named the account is written down where the other
 * tabs see it: `''` once the session was ended, and nothing at all at the old address, where Cloudflare Access decides
 * who is signed in and no tab is told.
 *
 * It is not proof of anything, and opens nothing. It only ever takes away: a copy that is kept for another account is
 * not opened and not saved.
 */
const KEY = 'keel:account'

/** The account, `''` for a session that was ended, or null at the old address. */
export function accountHere(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Says who the server named: null for an answer of the old address. */
export function noteAccountHere(account: string | null): void {
  try {
    if (account === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, account)
  } catch {
    /* a browser that keeps nothing here is one whose tabs cannot be told apart, as at the old address */
  }
}

/** Whether what is kept for `account` may be opened or saved in this browser now. */
export function isAccountHere(account: string): boolean {
  const here = accountHere()
  return here === null || here === account
}

/** The account this page opened for, once the server has named one on a host of the app's own sign-in. */
let openFor: string | null = null

export const pageAccount = (): string | null => openFor

/** A page opens for one account and is loaded again for another, so this is set once. Null is for a test's next page. */
export function openPageFor(account: string | null): void {
  openFor = account
}

/**
 * Whether the browser's session is no longer the one this page is open on: someone else signed in from another tab, or
 * the session was ended there. The page goes on running until it has heard, and what it sends meanwhile would be sent
 * as the other person.
 */
export const hasChangedHands = (): boolean => openFor !== null && !isAccountHere(openFor)
