/**
 * `POST /api/store/token`: the caller's newest tag, made on their first ask. The app sends it to Apple with a purchase
 * as `appAccountToken`, so the purchase names the person who made it. A `POST` because the first ask writes.
 */
import { json } from '../http'
import { storeCaller, storeSettings, type StoreDeps, type StoreHandler } from './storeRoute'
import { newestStoreToken } from './storeTokens'

export function tokenRoute(deps: Pick<StoreDeps, 'now'>): StoreHandler {
  return async ({ env, data }) => {
    storeSettings(env)
    const caller = storeCaller(data)
    return json({ token: await newestStoreToken(env.DB, caller, deps.now()) })
  }
}
