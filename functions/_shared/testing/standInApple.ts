/**
 * A stand-in Apple, beside `standInGoogle.ts`: a `fetch` that serves Apple's key set and token endpoint, with a key
 * made at run time and every ID token signed here. Apple has no PKCE, so its token endpoint checks the client, that the
 * client secret is a signed token, and that the code is used once.
 */
import { APPLE_KEY_SET_URL } from '../auth/providers/idTokens'
import { APPLE_TOKEN_URL } from '../auth/providers/providerCalls'
import type { ProviderEnv } from '../auth/providers/providerSettings'
import { createIdp } from './accessIdp'
import { testAppleKey } from './appleTesting'

const SERVICES_ID = 'com.example.keel.web'

export interface StandInApple {
  /** The settings that make Apple configured, with a key of its own. */
  settings: ProviderEnv
  /** A `fetch` that answers Apple's two addresses and refuses any other. */
  fetch: typeof fetch
  /** The person `who` agrees on Apple's page for the trip `authorizeUrl` names: the code Apple posts back. */
  consent(
    authorizeUrl: URL,
    who: { sub: string; email: string },
  ): string
  /** Every code and token the stand-in made, for a test that checks none reaches a log or a body. */
  made: string[]
}

const answer = (
  value: unknown,
  status = 200,
) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

export async function createStandInApple(now: () => Date): Promise<StandInApple> {
  const idp = await createIdp('apple-key-1')
  const issued = new Map<string, { nonce: string; sub: string; email: string }>()
  const made: string[] = []

  async function token(form: Record<string, string>): Promise<Response> {
    const code = issued.get(form.code ?? '')
    if (code === undefined) return answer({ error: 'invalid_grant' }, 400)
    if (form.client_id !== SERVICES_ID || (form.client_secret ?? '').split('.').length !== 3) {
      return answer({ error: 'invalid_client' }, 400)
    }
    issued.delete(form.code as string)
    const at = Math.floor(now().getTime() / 1000)
    const idToken = await idp.sign({
      iss: 'https://appleid.apple.com',
      aud: SERVICES_ID,
      sub: code.sub,
      email: code.email,
      // Apple sends its flags as text.
      email_verified: 'true',
      is_private_email: 'true',
      nonce: code.nonce,
      nonce_supported: true,
      iat: at - 5,
      exp: at + 600,
    })
    const refreshToken = `refresh-${crypto.randomUUID()}`
    made.push(idToken, refreshToken)
    return answer({ id_token: idToken, refresh_token: refreshToken })
  }

  return {
    made,
    settings: {
      APPLE_SERVICES_ID: SERVICES_ID,
      APPLE_TEAM_ID: 'TESTTEAM01',
      APPLE_KEY_ID: 'TESTKEY001',
      APPLE_PRIVATE_KEY: (await testAppleKey()).pem,
    },
    fetch: async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url === APPLE_KEY_SET_URL) return answer(await idp.certs())
      if (url !== APPLE_TOKEN_URL) throw new Error(`the stand-in Apple does not answer ${url}`)
      return token(Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : []))
    },
    consent(
      authorizeUrl,
      who,
    ) {
      const code = `code-${crypto.randomUUID()}`
      issued.set(code, { nonce: authorizeUrl.searchParams.get('nonce') ?? '', ...who })
      made.push(code)
      return code
    },
  }
}
