/**
 * Where a sign-in started in the iPhone app ends, and the file that lets the app take it from there
 * (docs/SIGN-IN-IPHONE.md). The app shows the provider's page in the system's own sign-in sheet, which closes and hands
 * the app an address of Keel's host when it gets to one the app has claimed. Only an app Keel's host names in its
 * association file can claim one, so no other app on the phone can be given the hand-over, as one could with a scheme.
 */
import { isLocalDevelopmentHost } from '../access/accessIdentity'
import type { Env } from '../env'

/** The address the sheet ends at. The app claims this path and no other. */
export const IOS_RETURN_PATH = '/api/auth/ios/return'

/**
 * The same, for a simulator: iOS ties no app to `localhost`, so there the app registers a scheme. Any app can register
 * one, so it is never sent by a deployed host.
 */
const DEVELOPMENT_RETURN = 'keel-dev:/signed-in'

/** `<team id>.<bundle id>`, with no wildcard. */
const APP_ID = /^[A-Z0-9]{10}(\.[A-Za-z0-9-]+)+$/

/** The setting a warning was last logged for, so a bad entry is reported once per isolate and not on every request. */
let warnedFor: string | undefined

/**
 * The apps Keel's host vouches for, from `IOS_APP_IDS` (comma-separated). Unset or empty means none, and then signing in
 * from the iPhone app does not exist. An entry that is not an app id names no app, so it is left out, and one line in
 * the log says how many were, naming none of them.
 */
export function iosAppIds(env: Pick<Env, 'IOS_APP_IDS'>): string[] {
  const raw = env.IOS_APP_IDS ?? ''
  const entries = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  const ids = entries.filter((id) => APP_ID.test(id))
  const ignored = entries.length - ids.length
  if (ignored > 0 && warnedFor !== raw) {
    warnedFor = raw
    console.warn(`sign-in: IOS_APP_IDS has ${ignored} that ${ignored === 1 ? 'is' : 'are'} no app id, ignored`)
  }
  return [...new Set(ids)]
}

/**
 * The address a trip of the iPhone app ends at, on the request's own host: `?h=` with the hand-over, or `?error=` with
 * why there is none. Always https on a deployed host, whatever the request says of itself.
 */
export function iosReturnAddress(
  request: Request,
  came: { handover: string } | { error: string },
): string {
  const query = 'handover' in came ? `h=${came.handover}` : `error=${came.error}`
  if (isLocalDevelopmentHost(request)) return `${DEVELOPMENT_RETURN}?${query}`
  return `https://${new URL(request.url).host}${IOS_RETURN_PATH}?${query}`
}

/**
 * What iOS asks Keel's host for, to learn which apps may claim its addresses. `webcredentials` and `applinks` are both
 * there because Apple does not say which of the two the sheet's https return goes by. The links are only those to the
 * return, so that no other address of Keel opens the app.
 */
export function appSiteAssociation(appIds: readonly string[]) {
  return {
    applinks: { details: [{ appIDs: appIds, components: [{ '/': IOS_RETURN_PATH }] }] },
    webcredentials: { apps: appIds },
  }
}
