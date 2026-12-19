/** What the gate holds of the person, and how each kind of answer changes it. */
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { openPageFor, pageAccount } from '#src/data/accountHere.ts'
import { NO_ANSWER } from '#src/data/answerLimits.ts'
import { ApiError, isAccessDenied, isOwnSignInWanted, isSignInWanted } from '#src/data/apiClient.ts'
import { reason } from '#src/data/reason.ts'

/**
 * `answered` when the server replied (with a refusal or an error), so this is not a network that failed. `signIn` when
 * what came back asks for a sign-in (`SignInWantedError`): the network works and the session has ended. `own` when the
 * app's own sign-in said the session has ended, and not Cloudflare Access: there is a sign-in screen to show.
 */
export interface Failure {
  message: string
  answered: boolean
  signIn: boolean
  own: boolean
}

/** What the server last said of the person, and why it has not said, when it has not. */
export interface Gate {
  access: AccessStatusResponse | null
  failure: Failure | null
}

export const UNASKED: Gate = { access: null, failure: null }
/** The page is about to be loaded again for someone else (`afterWord`). It looks like `UNASKED` until it is. */
export const CHANGED_HANDS: Gate = { ...UNASKED }
export const SIGNED_OUT: Gate = {
  access: null,
  failure: { message: 'Signed out', answered: true, signIn: false, own: true },
}
export const UNANSWERED: Failure = { message: NO_ANSWER, answered: false, signIn: false, own: false }

/**
 * What the server's word on the person leaves the gate at. A page opens for one account. When it hears of another it
 * shows nothing and loads again, once what was on screen has gone: a long import, a decision waiting out its undo or a
 * toast with a payee in it would otherwise live on under the other person.
 */
export function afterWord(status: AccessStatusResponse): Gate {
  if (status.via === 'session') {
    if (pageAccount() !== null && pageAccount() !== status.account) return CHANGED_HANDS
    openPageFor(status.account)
  }
  return { access: status, failure: null }
}

/**
 * What a request that failed leaves the gate at. Asking again changes what is shown only when the server says who the
 * person is or refuses them: an app that is open, on the server's word or on a saved copy, stays open when the request
 * fails, and says so itself. On a host of the app's own sign-in a session that ran out is the server's word too, so an
 * open app goes on as it would start then, on the saved copy. On a saved copy the newest failure replaces the one before
 * when neither is the server's answer, since it says whether the trouble is the network's or the sign-in's. `unused` says
 * that a computer went unused for 7 days: only the server's word that the person is signed in leaves the app open then.
 */
export function afterFailure(
  err: unknown,
  unused: boolean,
): (was: Gate) => Gate {
  const failure = {
    message: reason(err),
    answered: err instanceof ApiError,
    signIn: isSignInWanted(err),
    own: isOwnSignInWanted(err),
  }
  return (was) => {
    // The refusal that ended the session closed the app first (`useWordOfAnyAnswer`); it stays closed until someone is named.
    if (was === SIGNED_OUT) return was
    const first = !was.access && !was.failure
    const newer = was.failure?.answered === false && !failure.answered
    const ranOut = failure.signIn && was.access?.via === 'session'
    return isAccessDenied(err) || first || newer || ranOut || unused ? { access: null, failure } : was
  }
}

/** No answer within the limit: what the server said last stands, and a failure that was the network's or the sign-in's gives way. */
export const afterLimit =
  (unused: boolean) =>
  (was: Gate): Gate =>
    (was.access && !unused) || was.failure?.answered ? was : { access: null, failure: UNANSWERED }

/** A write was answered 402: the app stays where it is and takes no more of them. Nothing at the old address sends one. */
export const afterBarred = (was: Gate): Gate =>
  was.access?.via === 'session' ? { ...was, access: { ...was.access, mayWrite: false } } : was
