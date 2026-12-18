import { SIGN_IN_ANSWER_MS } from './answerLimits'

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

/** Whether `account` is the one this browser is signed in to, as far as it has been told. */
export function isAccountHere(account: string): boolean {
  const here = accountHere()
  return here === null || here === account
}

/**
 * A sign-in that is being finished: the cookie may already be the next person's while the note above still names the last
 * one, and the page that would change it can be gone (reloaded, or closed by the phone) before it has. Kept as the time
 * and the account the note named then, so a note that has changed since is believed at once. The tab that finishes it
 * keeps the same text, to know it for its own after a reload.
 */
const SIGNING_IN_KEY = 'keel:signing-in'
/** When someone last signed in, so a tab of the same account, whose note does not change, can tell. */
const SIGNED_IN_KEY = 'keel:signed-in'

export const isSigningIn = (): boolean => {
  try {
    const kept = localStorage.getItem(SIGNING_IN_KEY)
    return kept !== null && kept.slice(kept.indexOf(' ') + 1) === (accountHere() ?? '')
  } catch {
    return false
  }
}

/** Called before anything can change the cookie: from here until it is settled no copy is opened. */
export function noteSigningIn(now = Date.now()): void {
  try {
    const mark = `${now} ${accountHere() ?? ''}`
    localStorage.setItem(SIGNING_IN_KEY, mark)
    sessionStorage.setItem(SIGNING_IN_KEY, mark)
  } catch {
    /* as above: such a browser keeps no copy apart by account either */
  }
}

/** The sign-in this tab was finishing is over. `signedIn` says that it worked, after the note has changed. */
export function noteSignInOver(signedIn: boolean): void {
  try {
    localStorage.removeItem(SIGNING_IN_KEY)
    sessionStorage.removeItem(SIGNING_IN_KEY)
    if (signedIn) localStorage.setItem(SIGNED_IN_KEY, String(Date.now()))
  } catch {
    /* no tab can be told */
  }
}

/**
 * How long the server's word on who is signed in does not yet settle a sign-in that was left unfinished: none in the tab
 * that left it, and in any other what is left of `SIGN_IN_ANSWER_MS`, since the tab that does it may still be there and
 * the cookie still change. Null when none was left.
 */
function unsettledFor(now: number): number | null {
  try {
    const kept = localStorage.getItem(SIGNING_IN_KEY)
    if (kept === null) return null
    if (sessionStorage.getItem(SIGNING_IN_KEY) === kept) return 0
    return Math.max(0, Number.parseInt(kept, 10) + SIGN_IN_ANSWER_MS + 1 - now)
  } catch {
    return null
  }
}

/** As `unsettledFor`, for a page to ask the server by then. Null too when the note has changed, which settles it. */
export const signInLeft = (now = Date.now()): number | null => (isSigningIn() ? unsettledFor(now) : null)

/**
 * The server has said who is signed in (`named`) or that nobody is, so a sign-in left unfinished no longer matters, once
 * no other tab can still be finishing it. Its tab cannot say any more that it worked, so this one does.
 */
export function settleSigningIn(
  named: boolean,
  now = Date.now(),
): void {
  if (unsettledFor(now) === 0) noteSignInOver(named)
}

export function lastSignedIn(): string | null {
  try {
    return localStorage.getItem(SIGNED_IN_KEY)
  } catch {
    return null
  }
}

/** Whether a copy kept for `account` may be opened or saved now: it is here, and nobody is being signed in. */
export const mayHoldCopyOf = (account: string): boolean => isAccountHere(account) && !isSigningIn()

/** The account this page opened for, once the server has named one on a host of the app's own sign-in. */
let openFor: string | null = null

export const pageAccount = (): string | null => openFor

/** A page opens for one account and is loaded again for another, so this is set once. Null is for a test's next page. */
export function openPageFor(account: string | null): void {
  openFor = account
}

/**
 * Whether the browser's session is no longer the one this page is open on, or may not be: someone else signed in from
 * another tab or is just doing so, or the session was ended there. The page goes on running until it has heard, and what
 * it sends meanwhile would be sent as the other person.
 */
export const hasChangedHands = (): boolean => openFor !== null && !mayHoldCopyOf(openFor)
