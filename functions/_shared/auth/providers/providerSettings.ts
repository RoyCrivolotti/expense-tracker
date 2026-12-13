import type { Env } from '#functions/_shared/env.ts'
import { HttpError } from '#functions/_shared/http.ts'

export type SignInProvider = 'google' | 'apple'

export interface GoogleSettings {
  clientId: string
  clientSecret: string
}

export interface AppleSettings {
  /** Apple's `client_id` on the web, and the subject of the client secret. */
  servicesId: string
  teamId: string
  keyId: string
  /** The Sign in with Apple key's `.p8` text, read when a client secret is made. */
  privateKey: string
  /** The `aud` values an Apple ID token may carry: the Services ID alone until the native app adds its own. */
  audiences: readonly string[]
}

/** The settings sign-in reads, and only those. */
export type ProviderEnv = Partial<
  Pick<
    Env,
    | 'GOOGLE_CLIENT_ID'
    | 'GOOGLE_CLIENT_SECRET'
    | 'APPLE_SERVICES_ID'
    | 'APPLE_TEAM_ID'
    | 'APPLE_KEY_ID'
    | 'APPLE_PRIVATE_KEY'
  >
>

const SETTINGS = {
  google: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  apple: ['APPLE_SERVICES_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'],
} as const satisfies Record<SignInProvider, ReadonlyArray<keyof ProviderEnv>>

export const PROVIDER_LABEL: Record<SignInProvider, string> = { google: 'Google', apple: 'Apple' }

function firstMissing(
  env: ProviderEnv,
  provider: SignInProvider,
): string | null {
  return SETTINGS[provider].find((name) => (env[name] ?? '').trim() === '') ?? null
}

/**
 * The provider is not set up here: a 503 that names the setting, and a log line that does the same. Neither ever holds
 * a value, so a half-set secret cannot leak through the answer or the log.
 */
export function notConfigured(
  provider: SignInProvider,
  setting: string,
  problem = 'is not set',
): never {
  const message = `Sign-in with ${PROVIDER_LABEL[provider]} is not configured: ${setting} ${problem}`
  console.warn(`sign-in: ${message}`)
  throw new HttpError(503, message)
}

/** The providers whose every setting is present, in the order a sign-in screen offers them. */
export function configuredProviders(env: ProviderEnv): SignInProvider[] {
  return (['google', 'apple'] as const).filter((provider) => firstMissing(env, provider) === null)
}

function read(
  env: ProviderEnv,
  provider: SignInProvider,
): void {
  const missing = firstMissing(env, provider)
  if (missing !== null) notConfigured(provider, missing)
}

export function googleSettings(env: ProviderEnv): GoogleSettings {
  read(env, 'google')
  return {
    clientId: (env.GOOGLE_CLIENT_ID as string).trim(),
    clientSecret: (env.GOOGLE_CLIENT_SECRET as string).trim(),
  }
}

export function appleSettings(env: ProviderEnv): AppleSettings {
  read(env, 'apple')
  const servicesId = (env.APPLE_SERVICES_ID as string).trim()
  return {
    servicesId,
    teamId: (env.APPLE_TEAM_ID as string).trim(),
    keyId: (env.APPLE_KEY_ID as string).trim(),
    privateKey: env.APPLE_PRIVATE_KEY as string,
    audiences: [servicesId],
  }
}
