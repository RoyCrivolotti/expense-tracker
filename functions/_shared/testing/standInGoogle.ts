/**
 * A stand-in Google for tests that go all the way through a sign-in: a `fetch` that serves Google's key set and token
 * endpoint, with a key made in the test and every ID token signed here. `consent` plays the person agreeing on
 * Google's page and returns the code Google would send back. The token endpoint checks the client, the PKCE verifier
 * against the challenge the trip was started with, and that the code is used once.
 */
import { GOOGLE_KEY_SET_URL } from '../auth/providers/idTokens'
import { GOOGLE_TOKEN_URL } from '../auth/providers/providerCalls'
import { pkceChallenge } from '../auth/signInFlows'
import { createIdp, type Idp } from './accessIdp'

export const STAND_IN_GOOGLE_CLIENT = 'test-client.apps.example'
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
export const STAND_IN_GOOGLE_SECRET = ['google', 'client', 'secret', 'for', 'tests'].join('-')

export interface StandInGoogle {
  /** A `fetch` that answers Google's two addresses and refuses any other. */
  fetch: typeof fetch
  /** The person `who` agrees on Google's page for the trip `authorizeUrl` names: the code Google sends back. */
  consent(
    authorizeUrl: URL,
    who: { sub: string; email: string },
  ): string
  /** Every token the stand-in made, for a test that checks none reaches a log or a body. */
  made: string[]
}

const answer = (
  value: unknown,
  status = 200,
) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

export async function createStandInGoogle(now: () => Date): Promise<StandInGoogle> {
  const idp: Idp = await createIdp('google-key-1')
  const issued = new Map<string, { nonce: string; challenge: string; sub: string; email: string }>()
  const made: string[] = []

  async function token(form: Record<string, string>): Promise<Response> {
    const code = issued.get(form.code ?? '')
    if (code === undefined) return answer({ error: 'invalid_grant' }, 400)
    if (form.client_id !== STAND_IN_GOOGLE_CLIENT || form.client_secret !== STAND_IN_GOOGLE_SECRET) {
      return answer({ error: 'invalid_client' }, 401)
    }
    if ((await pkceChallenge(form.code_verifier ?? '')) !== code.challenge)
      return answer({ error: 'invalid_grant' }, 400)
    issued.delete(form.code as string)
    const at = Math.floor(now().getTime() / 1000)
    const idToken = await idp.sign({
      iss: 'https://accounts.google.com',
      aud: STAND_IN_GOOGLE_CLIENT,
      azp: STAND_IN_GOOGLE_CLIENT,
      sub: code.sub,
      email: code.email,
      email_verified: true,
      nonce: code.nonce,
      iat: at - 5,
      exp: at + 3600,
    })
    made.push(idToken)
    return answer({ id_token: idToken })
  }

  return {
    made,
    fetch: async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url === GOOGLE_KEY_SET_URL) return answer(await idp.certs())
      if (url !== GOOGLE_TOKEN_URL) throw new Error(`the stand-in Google does not answer ${url}`)
      return token(Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : []))
    },
    consent(
      authorizeUrl,
      who,
    ) {
      const code = `code-${crypto.randomUUID()}`
      issued.set(code, {
        nonce: authorizeUrl.searchParams.get('nonce') ?? '',
        challenge: authorizeUrl.searchParams.get('code_challenge') ?? '',
        ...who,
      })
      made.push(code)
      return code
    },
  }
}
