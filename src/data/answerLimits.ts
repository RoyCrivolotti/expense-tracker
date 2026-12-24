/**
 * How long the start of the app waits for the server before it goes on without the answer. A connection that takes a
 * request and never answers (a train, a Wi-Fi that wants a sign-in first) is not reported as offline, and the browser
 * gives up on its own only after a minute or more. The limits on the start end no request: an answer that comes later is
 * still used, so on a slow connection that works the limit costs nothing but the wait.
 */

/**
 * For the server to say who is signed in: one small request, which a poor phone connection answers in a second or two.
 * Nothing kept on the device is shown before this answer or this limit, since the page cannot know who is signed in.
 */
export const ACCESS_ANSWER_MS = 4000

/**
 * For the two requests of a sign-in that the person waits on with nothing else to do: the start, and the redeem on the
 * way back. Unlike the others this limit ends the request, since what it would do late (go to the provider's page, sign
 * someone in) would come after the person has been told it did not work. So it is longer than a poor connection needs.
 */
export const SIGN_IN_ANSWER_MS = 10_000

/**
 * For the tag a purchase carries, between the tap on Subscribe and the plans. The iPhone app lets a click speak for the
 * person for 15 seconds (`StoreOps.clickWindow`), so a longer wait here would end in the app saying no.
 */
export const STORE_TAG_MS = 10_000

/**
 * For the server's answer about one purchase, for which it asks Apple several things in turn. Nothing is lost when it
 * passes: the app keeps the purchase, and it is claimed again.
 */
export const STORE_CLAIM_MS = 30_000

/**
 * For the first read of the ledger: the reference, then the rows and the sums, three or four requests one after
 * another and the largest the app makes, so twice the wait for one.
 */
export const LEDGER_ANSWER_MS = 8000

/**
 * For the browser's own store to hand over a saved copy, while the person waits on a screen that has nothing else to
 * say. A store that has not answered by now is not going to.
 */
export const COPY_LOOK_UP_MS = 3000

/**
 * What the app says went wrong when a limit passed with nothing to show in the answer's place. It is read under
 * "Couldn't load expense data", so it takes that screen's plain apostrophe.
 */
export const NO_ANSWER = "Can't reach the server"

/** `promise`, or `fallback` when it has not settled after `ms`. */
export function within<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
