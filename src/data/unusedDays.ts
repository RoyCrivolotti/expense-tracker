/**
 * The 7 days a computer keeps someone's saved copy without being used, on a host of the app's own sign-in. The server
 * ends a computer's session after them (`functions/_shared/auth/sessions.ts`) and says so when it names the person
 * (`idleDays`); this is the same count kept here, for a browser that cannot ask it. A phone's session has no such note,
 * and its copy stays until the server has something to say of it.
 *
 * The note is the time of the last use: an answer of the server's that named the person or, with no server to ask, the
 * app open in front of someone. It goes by the device's clock, so it only ever hides a copy. Removing one waits for the
 * server to say that the session is over (`forgetUnusedCopy`), and its word that it is not starts the days again.
 */
import { accountHere } from './accountHere'

/** `<time> <account>`. Never read or written at the old address. */
const KEY = 'keel:last-used'

const DAY_MS = 24 * 60 * 60 * 1000
export const UNUSED_DAYS = 7
const UNUSED_MS = UNUSED_DAYS * DAY_MS

/**
 * How old the last use gets before an app in use asks the server again, as often as the server writes it down; so a
 * session can last this much longer than its days.
 */
export const USE_NOTED_MS = 60 * 60 * 1000

/** When `account` last used this browser, or null when no days count here: at the old address, and on a phone. */
export function lastUse(account: string): number | null {
  if (accountHere() === null) return null
  try {
    const note = localStorage.getItem(KEY)
    if (note === null) return null
    const space = note.indexOf(' ')
    // An unreadable time is kept as one, and counts as long ago (`isLongAgo`).
    return note.slice(space + 1) === account ? Number.parseInt(note.slice(0, space), 10) : null
  } catch {
    return null
  }
}

function write(note: string | null): void {
  try {
    if (note === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, note)
  } catch {
    /* a browser that keeps nothing here keeps no account either (`accountHere.ts`) */
  }
}

/** Written so that a time that is no number is long ago. One that is yet to come is not: the clock was set back. */
const isLongAgo = (
  last: number,
  now: number,
): boolean => !(now - last < UNUSED_MS)

/** The server has named `account`, on a session that may go `idleDays` unused: that is a use, whatever the note said. */
export function noteNamed(
  account: string,
  idleDays: number | undefined,
  now = Date.now(),
): void {
  write(idleDays === UNUSED_DAYS ? `${now} ${account}` : null)
}

/** `account` has just signed in again, so their days start again if they were counted. How many is the status's to say. */
export function noteSignedIn(
  account: string,
  now = Date.now(),
): void {
  if (lastUse(account) !== null) write(`${now} ${account}`)
}

/**
 * The app is open in front of someone and the server cannot be asked. That keeps days that are running from ending, and
 * never starts them again once they have: only the server can. A time that is yet to come is put right by it.
 */
export function noteUsedUnasked(now = Date.now()): void {
  const account = accountHere()
  const last = account ? lastUse(account) : null
  if (account && last !== null && !isLongAgo(last, now)) write(`${now} ${account}`)
}

/** Nobody's days are counted any more: the session was ended on purpose, and everything kept goes with it. */
export const forgetDays = (): void => write(null)

/** Whether the days of `account` are counted here: their session is a computer's. */
export const countsDays = (account: string): boolean => lastUse(account) !== null

/** Whether `account` has not used this browser for 7 days, as far as its clock can say. */
export function isUnused(
  account: string | null,
  now = Date.now(),
): boolean {
  const last = account ? lastUse(account) : null
  return last !== null && isLongAgo(last, now)
}

/**
 * How long until nobody can have used the app since `account` last did and the server's own limit has passed too, which
 * is when an app left open asks whether the session is over. Null when no days are counted.
 */
export function untilSurelyUnused(
  account: string,
  now = Date.now(),
): number | null {
  const last = lastUse(account)
  if (last === null) return null
  return isLongAgo(last, now - USE_NOTED_MS) ? 0 : last + UNUSED_MS + USE_NOTED_MS - now
}

/** Whether the last use is old enough to ask the server again now that the app is used, or is yet to come. */
export function isUseDue(
  account: string,
  now = Date.now(),
): boolean {
  const last = lastUse(account)
  return last !== null && !(now >= last && now - last < USE_NOTED_MS)
}

/** Kept in the tab's own storage: it is about the page that loads next in it. */
const NOBODY_KEY = 'keel:nobody-here'

/**
 * The page is about to load itself again, for a new version of the app. Opening it is a use, so when nobody has used the
 * app for an hour the page that loads next is told that nobody opened it. At the old address nothing is written.
 */
export function noteNobodyHere(now = Date.now()): void {
  const account = accountHere()
  if (!account || !isUseDue(account, now)) return
  try {
    sessionStorage.setItem(NOBODY_KEY, '1')
  } catch {
    /* the days start again, as for an app that is opened */
  }
}

/** Whether this page was loaded with nobody there, said once. */
export function takeNobodyHere(): boolean {
  if (!accountHere()) return false
  try {
    const nobody = sessionStorage.getItem(NOBODY_KEY) !== null
    sessionStorage.removeItem(NOBODY_KEY)
    return nobody
  } catch {
    return false
  }
}

/**
 * The same of a saved copy, which carries that its days count (`unusedDays`) for a browser that has lost the note. The
 * last use is then when it was saved, which the server had just answered for.
 */
export function isCopyUnused(
  copy: { owner: string; unusedDays?: number | undefined; savedAt?: string | undefined },
  now = Date.now(),
): boolean {
  if (lastUse(copy.owner) !== null) return isUnused(copy.owner, now)
  return copy.unusedDays === UNUSED_DAYS && isLongAgo(Date.parse(copy.savedAt ?? ''), now)
}
