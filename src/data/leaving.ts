/**
 * That this browser has asked the server to end its session: to sign out, or to delete the account. The answer takes the
 * session's cookie with it, and the tab can be gone by then (closed, loaded again, or ended by the phone). The next start
 * then has no cookie, the server can only say that nobody is signed in, and that is also what it says of a session that
 * ran out, which keeps the saved copy and opens it. So it is written down before the request is sent, and until the
 * server has settled it no copy is opened, with a network or without.
 *
 * Only on a host of the app's own sign-in: at the old address no account is written down (`accountHere.ts`).
 */
import { accountHere } from './accountHere'

/** `<time> <how> <account>`, as `noteLeaving.ts` writes it. */
export const LEAVING_KEY = 'keel:leaving'

export type Leaving = 'signed-out' | 'removed'

/**
 * How long the server may still be at it after the page has stopped waiting (`SIGN_IN_ANSWER_MS`): an answer that names
 * the person any sooner does not yet say that they stay.
 */
export const STILL_LEAVING_MS = 60_000
/** A session that was live when the note was written cannot have gone unused for its days this soon after. */
const SURE_MS = 24 * 60 * 60 * 1000

export interface Note {
  at: number
  how: Leaving
  account: string
}

export function parseLeaving(note: string): Note | null {
  const [at, how, ...account] = note.split(' ')
  if (!account.length) return null
  return { at: Number(at), how: how === 'removed' ? how : 'signed-out', account: account.join(' ') }
}

export function leavingNote(): Note | null {
  try {
    return parseLeaving(localStorage.getItem(LEAVING_KEY) ?? '')
  } catch {
    return null
  }
}

/** Everything kept has gone, or someone has signed in since. */
export function forgetLeaving(): void {
  try {
    localStorage.removeItem(LEAVING_KEY)
  } catch {
    /* nothing kept, nothing to forget */
  }
}

/** Whether the server may still be at it. By a clock set back since, a note would otherwise last until that time returns. */
export const isRecent = (
  note: Note,
  now: number,
): boolean => Math.abs(now - note.at) < STILL_LEAVING_MS

/** Whether `account` may have left from this browser, so that no copy of theirs is opened. */
export const isLeaving = (account: string): boolean => leavingNote()?.account === account

/**
 * What to say of the account this browser was signed in to, once the server says that nobody is: null when it did not
 * ask to leave, so that the session ran out. After a day it may have run out as well, and nothing may have been deleted.
 */
export function leftAs(now = Date.now()): Leaving | null {
  const note = leavingNote()
  if (!note || note.account !== accountHere()) return null
  return now - note.at < SURE_MS ? note.how : 'signed-out'
}

/**
 * The server has named `account` (null at the old address): nobody else left, and after `STILL_LEAVING_MS` nor did they.
 * True when that settled a note.
 */
export function settleLeaving(
  account: string | null,
  now = Date.now(),
): boolean {
  const note = leavingNote()
  if (!note || (note.account === account && isRecent(note, now))) return false
  forgetLeaving()
  return true
}
