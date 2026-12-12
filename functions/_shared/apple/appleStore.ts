import type { Env } from '../env'
import { isLocalDevelopmentHost } from '../access/accessIdentity'
import { createAppleStoreClient } from './appleClient'
import type { AppleLogger } from './appleTransport'
import type { AppleStoreApi } from './appleStoreApi'
import { FakeAppleStoreApi } from './fakeAppleStoreApi'

export type AppleEnv = Pick<
  Env,
  | 'APPLE_IAP_KEY_ID'
  | 'APPLE_IAP_ISSUER_ID'
  | 'APPLE_IAP_PRIVATE_KEY'
  | 'APPLE_BUNDLE_ID'
  | 'APPLE_APP_APPLE_ID'
  | 'APPLE_PRODUCT_IDS'
  | 'APPLE_ACCEPT_SANDBOX'
  | 'APPLE_API'
>

/** What the store routes check Apple's answers against. */
export interface AppleStoreSettings {
  bundleId: string
  productIds: string[]
  /** Apple's numeric app id, which production answers carry; null when unset. */
  appAppleId: number | null
  /** Whether a sandbox purchase may be stored or brought up to date: only during a review or a test round. */
  acceptSandbox: boolean
}

const blank = (value: string | undefined) => (value ?? '').trim() === ''

/** A setting left wrong would otherwise log one line per request; once per isolate says the same. */
const said = new Set<string>()
function sayOnce(
  log: (message: string) => void,
  message: string,
): void {
  if (said.has(message)) return
  said.add(message)
  log(message)
}

/**
 * The store's settings, or null when the store is off. Off is the state of a deployment that sells nothing, so it is
 * never an error: the store routes answer 404 and nothing else changes.
 */
export function appleStoreSettings(env: AppleEnv): AppleStoreSettings | null {
  const productIds = (env.APPLE_PRODUCT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  if (blank(env.APPLE_BUNDLE_ID) || productIds.length === 0) return null
  const appAppleId = Number((env.APPLE_APP_APPLE_ID ?? '').trim())
  return {
    bundleId: (env.APPLE_BUNDLE_ID as string).trim(),
    productIds,
    appAppleId: Number.isSafeInteger(appAppleId) && appAppleId > 0 ? appAppleId : null,
    acceptSandbox: (env.APPLE_ACCEPT_SANDBOX ?? '').trim() === '1',
  }
}

export interface AppleStoreDeps {
  fetch?: typeof fetch
  now?: () => number
  log?: AppleLogger
}

/**
 * The Apple client a caller may use, or null when the store is off or its key settings are missing or unusable.
 *
 * `request` is the request being served, or null for a caller that has none (a scheduled run). The fake is built only
 * when `APPLE_API=fake` AND the request went to a local development host; anywhere else the setting is ignored and the
 * real client is built, so a setting copied to a deployment cannot switch Apple off.
 */
export async function appleStoreApi(
  env: AppleEnv,
  request: Request | null,
  deps: AppleStoreDeps = {},
): Promise<AppleStoreApi | null> {
  const settings = appleStoreSettings(env)
  if (settings === null) return null
  const now = deps.now ?? Date.now
  const wantsFake = (env.APPLE_API ?? '').trim() === 'fake'
  if (wantsFake && request !== null && isLocalDevelopmentHost(request)) {
    return new FakeAppleStoreApi(request, { ...settings, now, inventPurchases: true })
  }
  if (wantsFake) sayOnce(console.warn, 'apple: APPLE_API=fake is ignored off a local development host')
  return realClient(env, settings, deps)
}

const KEY_SETTINGS = ['APPLE_IAP_KEY_ID', 'APPLE_IAP_ISSUER_ID', 'APPLE_IAP_PRIVATE_KEY'] as const

async function realClient(
  env: AppleEnv,
  settings: AppleStoreSettings,
  deps: AppleStoreDeps,
): Promise<AppleStoreApi | null> {
  const missing = KEY_SETTINGS.filter((name) => blank(env[name]))
  if (missing.length > 0) {
    sayOnce(console.warn, `apple: the store is off until these are set: ${missing.join(', ')}`)
    return null
  }
  try {
    return await createAppleStoreClient(
      {
        keyId: env.APPLE_IAP_KEY_ID as string,
        issuerId: env.APPLE_IAP_ISSUER_ID as string,
        privateKey: env.APPLE_IAP_PRIVATE_KEY as string,
        bundleId: settings.bundleId,
        acceptSandbox: settings.acceptSandbox,
        appAppleId: settings.appAppleId,
      },
      {
        fetch:
          deps.fetch ??
          ((
            input,
            init,
          ) => fetch(input, init)),
        now: deps.now ?? Date.now,
        ...(deps.log === undefined ? {} : { log: deps.log }),
      },
    )
  } catch {
    // Fixed words only: the error being swallowed could quote the key.
    sayOnce(console.error, 'apple: the store is off because APPLE_IAP_PRIVATE_KEY is not a usable In-App Purchase key')
    return null
  }
}
