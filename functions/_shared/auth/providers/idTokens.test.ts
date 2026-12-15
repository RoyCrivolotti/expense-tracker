// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIdp, type Idp } from '#functions/_shared/testing/accessIdp.ts'
import type { KeyInSet } from '#functions/_shared/jwt/keySetCache.ts'
import { APPLE_KEY_SET_URL, GOOGLE_KEY_SET_URL, verifyAppleIdToken, verifyGoogleIdToken } from './idTokens'

/**
 * Each provider's ID token, right in every way but one. Every key is made here and every token signed here, so nothing
 * key- or token-shaped is ever written into the repo.
 */
const NOW = 1_800_000_000
const CLIENT_ID = 'test-client.apps.example'
const SERVICES_ID = 'com.example.keel.web'
const NONCE = 'nonce-for-this-sign-in'
const EMAIL = 'owner@example.com'

let google: Idp
let apple: Idp
let stranger: Idp
let keys: KeyInSet & { calls: Array<[string, string]> }
let logged: string[]

beforeAll(async () => {
  google = await createIdp('google-key-1')
  apple = await createIdp('apple-key-1')
  // Holds the same key id as Google's key but another key: a forged signature.
  stranger = await createIdp('google-key-1')
})

beforeEach(() => {
  logged = []
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '))
  })
  const calls: Array<[string, string]> = []
  keys = Object.assign(
    (url: string, kid: string) => {
      calls.push([url, kid])
      if (url === GOOGLE_KEY_SET_URL && kid === google.kid) return Promise.resolve(google.keyPair.publicKey)
      if (url === APPLE_KEY_SET_URL && kid === apple.kid) return Promise.resolve(apple.keyPair.publicKey)
      return Promise.resolve(null)
    },
    { calls },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
})

const googleClaims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT_ID,
  azp: CLIENT_ID,
  sub: '100000000000000000001',
  email: EMAIL,
  email_verified: true,
  nonce: NONCE,
  iat: NOW - 5,
  exp: NOW + 3600,
  ...over,
})

const appleClaims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://appleid.apple.com',
  aud: SERVICES_ID,
  sub: '000001.test0000000000000000000000.0001',
  email: EMAIL,
  email_verified: 'true',
  is_private_email: 'false',
  nonce: NONCE,
  nonce_supported: true,
  iat: NOW - 5,
  exp: NOW + 600,
  ...over,
})

const asGoogle = (token: string) => verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: NONCE }, keys, NOW)
const asApple = (token: string) => verifyAppleIdToken(token, { audiences: [SERVICES_ID], nonce: NONCE }, keys, NOW)

/** The refusal's status and the reason the log gives; the caller always sees the same plain 401. */
const refusal = async (verifying: Promise<unknown>) =>
  verifying.then(
    () => null,
    (error: { status: number; message: string }) => ({
      status: error.status,
      message: error.message,
      reason: logged.at(-1) ?? '',
    }),
  )

describe('a Google ID token', () => {
  it('right in every way gives the person', async () => {
    expect(await asGoogle(await google.sign(googleClaims({ hd: 'example.com' })))).toEqual({
      sub: '100000000000000000001',
      email: EMAIL,
      emailVerified: true,
      hostedDomain: 'example.com',
    })
    expect(keys.calls).toEqual([[GOOGLE_KEY_SET_URL, google.kid]])
  })

  it('may name either form of Google issuer, carry no azp and say verified as a string', async () => {
    const token = await google.sign(
      googleClaims({ iss: 'accounts.google.com', azp: undefined, email_verified: 'true', hd: undefined }),
    )

    expect(await asGoogle(token)).toEqual({
      sub: '100000000000000000001',
      email: EMAIL,
      emailVerified: true,
      hostedDomain: null,
    })
  })

  it('is accepted up to a minute either side of its times, for clocks that disagree', async () => {
    expect(
      await asGoogle(await google.sign(googleClaims({ exp: NOW - 60, iat: NOW + 60, nbf: NOW + 60 }))),
    ).toBeTruthy()
  })
})

describe('an Apple ID token', () => {
  it('right in every way gives the person', async () => {
    expect(await asApple(await apple.sign(appleClaims({ transfer_sub: 'transfer.test.0001' })))).toEqual({
      sub: '000001.test0000000000000000000000.0001',
      email: EMAIL,
      emailVerified: true,
      isPrivateEmail: false,
      transferSub: 'transfer.test.0001',
    })
    expect(keys.calls).toEqual([[APPLE_KEY_SET_URL, apple.kid]])
  })

  it('may carry no email, and says verified and private as booleans or strings', async () => {
    const token = await apple.sign(
      appleClaims({ email: undefined, email_verified: true, is_private_email: 'true', nonce_supported: 'true' }),
    )

    expect(await asApple(token)).toEqual({
      sub: '000001.test0000000000000000000000.0001',
      email: null,
      emailVerified: true,
      isPrivateEmail: true,
      transferSub: null,
    })
  })

  it('reads an unverified address as unverified rather than refusing it', async () => {
    const token = await apple.sign(appleClaims({ email_verified: false, is_private_email: true }))

    expect(await asApple(token)).toMatchObject({ emailVerified: false, isPrivateEmail: true })
  })
})

/** Breaking cases both providers share: each token is right but for the one thing named. */
const shared: Array<[string, Record<string, unknown>, { alg?: string; kid?: string | null; forged?: true }, string]> = [
  ['alg none', {}, { alg: 'none' }, 'token is not RS256'],
  ['alg HS256', {}, { alg: 'HS256' }, 'token is not RS256'],
  ['alg ES256', {}, { alg: 'ES256' }, 'token is not RS256'],
  ['no kid', {}, { kid: null }, 'token names no key'],
  ['a kid the set does not hold', {}, { kid: 'unknown-key' }, 'token names a key'],
  ['a signature by another key', {}, { forged: true }, 'signature does not match'],
  ['another issuer', { iss: 'https://issuer.example' }, {}, 'wrong issuer'],
  ['no issuer', { iss: undefined }, {}, 'wrong issuer'],
  ['another audience', { aud: 'another-client' }, {}, 'wrong audience'],
  ['two audiences, ours among them', { aud: '$AUD,another-client' }, {}, 'audience is not one value'],
  ['expired more than a minute ago', { exp: NOW - 61 }, {}, 'token expired'],
  ['no expiry', { exp: undefined }, {}, 'token expired'],
  ['issued more than a minute in the future', { iat: NOW + 61 }, {}, 'token issued in the future'],
  ['no issue time', { iat: undefined }, {}, 'token issued in the future'],
  ['not valid for another minute', { nbf: NOW + 61 }, {}, 'token not valid yet'],
  ['no nonce', { nonce: undefined }, {}, 'nonce does not match this sign-in'],
  ['another nonce', { nonce: `${NONCE}-other` }, {}, 'nonce does not match this sign-in'],
  ['a nonce that is not text', { nonce: 7 }, {}, 'nonce does not match this sign-in'],
  ['no subject', { sub: undefined }, {}, 'subject is missing or too long'],
  ['an empty subject', { sub: '' }, {}, 'subject is missing or too long'],
  ['a subject over 255 characters', { sub: 's'.repeat(256) }, {}, 'subject is missing or too long'],
]

describe.each([
  {
    name: 'Google',
    idp: () => google,
    audience: CLIENT_ID,
    claims: googleClaims,
    verify: asGoogle,
  },
  {
    name: 'Apple',
    idp: () => apple,
    audience: SERVICES_ID,
    claims: appleClaims,
    verify: asApple,
  },
])('$name: a token right but for one thing is refused', ({ idp, audience, claims, verify }) => {
  it.each(shared)('%s', async (_case, over, options, reason) => {
    const aud = over.aud === '$AUD,another-client' ? [audience, 'another-client'] : over.aud
    const body = claims({ ...over, ...(over.aud === undefined ? {} : { aud }) })
    const kid = options.kid === undefined ? idp().kid : options.kid
    const token = await idp().sign(body, {
      ...(options.alg ? { alg: options.alg } : {}),
      kid,
      ...(options.forged ? { key: stranger.keyPair.privateKey } : {}),
    })

    expect(await refusal(verify(token))).toEqual({
      status: 401,
      message: 'Not authenticated',
      reason: expect.stringContaining(reason) as unknown,
    })
  })

  it('a token that is not three parts', async () => {
    const [header, payload] = (await idp().sign(claims())).split('.')

    expect(await refusal(verify(`${header}.${payload}`))).toMatchObject({ status: 401 })
  })

  it('refuses another algorithm before any key is looked up', async () => {
    await refusal(verify(await idp().sign(claims(), { alg: 'HS256' })))

    expect(keys.calls).toEqual([])
  })
})

describe('a Google token right but for one thing is refused', () => {
  it.each([
    ['azp naming another client', { azp: 'another-client' }, 'azp names another client'],
    ['no email', { email: undefined }, 'email is missing'],
    ['an empty email', { email: '' }, 'email is missing'],
    ['email_verified false', { email_verified: false }, 'email is not verified'],
    ['email_verified "false"', { email_verified: 'false' }, 'email is not verified'],
    ['no email_verified', { email_verified: undefined }, 'email is not verified'],
  ])('%s', async (_case, over, reason) => {
    expect(await refusal(asGoogle(await google.sign(googleClaims(over))))).toEqual({
      status: 401,
      message: 'Not authenticated',
      reason: expect.stringContaining(reason) as unknown,
    })
  })

  it("Apple's issuer", async () => {
    const token = await google.sign(googleClaims({ iss: 'https://appleid.apple.com' }))

    expect(await refusal(asGoogle(token))).toMatchObject({ reason: expect.stringContaining('wrong issuer') as unknown })
  })

  it("signed by Apple's key: Apple's key set never answers for Google", async () => {
    const token = await apple.sign(googleClaims(), { kid: apple.kid })

    expect(await refusal(asGoogle(token))).toMatchObject({ status: 401 })
    expect(keys.calls).toEqual([[GOOGLE_KEY_SET_URL, apple.kid]])
  })
})

describe('an Apple token right but for one thing is refused', () => {
  it.each([
    ['nonce_supported false', { nonce_supported: false }, 'nonce is not supported'],
    ['nonce_supported "false"', { nonce_supported: 'false' }, 'nonce is not supported'],
    ['no nonce_supported', { nonce_supported: undefined }, 'nonce is not supported'],
    ['an email that is not text', { email: 7 }, 'email is not text'],
    ['an empty email', { email: '' }, 'email is not text'],
    ['a transfer_sub that is not text', { transfer_sub: 7 }, 'transfer_sub is not text'],
    ['an empty transfer_sub', { transfer_sub: '' }, 'transfer_sub is not text'],
  ])('%s', async (_case, over, reason) => {
    expect(await refusal(asApple(await apple.sign(appleClaims(over))))).toEqual({
      status: 401,
      message: 'Not authenticated',
      reason: expect.stringContaining(reason) as unknown,
    })
  })

  it("Google's issuer", async () => {
    const token = await apple.sign(appleClaims({ iss: 'https://accounts.google.com' }))

    expect(await refusal(asApple(token))).toMatchObject({ reason: expect.stringContaining('wrong issuer') as unknown })
  })

  it("signed by Google's key: Google's key set never answers for Apple", async () => {
    const token = await google.sign(appleClaims(), { kid: google.kid })

    expect(await refusal(asApple(token))).toMatchObject({ status: 401 })
    expect(keys.calls).toEqual([[APPLE_KEY_SET_URL, google.kid]])
  })

  it('for an audience the settings do not list', async () => {
    const token = await apple.sign(appleClaims({ aud: 'com.example.keel.other' }))

    expect(await refusal(asApple(token))).toMatchObject({
      reason: expect.stringContaining('wrong audience') as unknown,
    })
  })
})

describe('the nonce comparison', () => {
  it('reads every byte: digests that differ only at one place, any place, never match', async () => {
    const differAt = Array.from({ length: 32 }, (_, at) => `nonce-differing-at-${at}`)
    const tokens = await Promise.all(differAt.map((nonce) => google.sign(googleClaims({ nonce }))))
    const realDigest = crypto.subtle.digest.bind(crypto.subtle)
    // The two digests are made to agree everywhere but at one byte, so a comparison that stops short of the end passes
    // one of these tokens.
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      const text = new TextDecoder().decode(data)
      const at = differAt.indexOf(text)
      if (text !== NONCE && at === -1) return realDigest(algorithm, data)
      const bytes = new Uint8Array(32)
      if (at !== -1) bytes[at] = 1
      return bytes.buffer
    })

    for (const token of tokens) {
      expect(await refusal(asGoogle(token))).toMatchObject({
        reason: expect.stringContaining('nonce does not match this sign-in') as unknown,
      })
    }
    expect(await asGoogle(await google.sign(googleClaims()))).toMatchObject({ email: EMAIL })
  })
})

describe('what the caller passes', () => {
  it('an empty nonce is a mistake of the caller, never a match', async () => {
    const token = await google.sign(googleClaims({ nonce: '' }))

    await expect(verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: '' }, keys, NOW)).rejects.toThrow(
      'no nonce to compare',
    )
    await expect(verifyAppleIdToken(token, { audiences: [SERVICES_ID], nonce: '' }, keys, NOW)).rejects.toThrow(
      'no nonce to compare',
    )
  })

  it('no accepted audience is a mistake of the caller', async () => {
    await expect(
      verifyAppleIdToken(await apple.sign(appleClaims()), { audiences: [], nonce: NONCE }, keys, NOW),
    ).rejects.toThrow('no audience to accept')
  })
})

describe('the log of a refusal', () => {
  it('gives the reason and never the token, its subject, email or nonce', async () => {
    const tokens = [
      await google.sign(googleClaims({ nonce: 'wrong-nonce-value' })),
      await google.sign(googleClaims({ email_verified: false })),
      await apple.sign(appleClaims({ nonce_supported: false })),
      await apple.sign(appleClaims(), { key: stranger.keyPair.privateKey }),
    ]
    await refusal(asGoogle(tokens[0] as string))
    await refusal(asGoogle(tokens[1] as string))
    await refusal(asApple(tokens[2] as string))
    await refusal(asApple(tokens[3] as string))
    const log = logged.join('\n')

    expect(logged).toHaveLength(4)
    for (const token of tokens) {
      for (const part of token.split('.')) expect(log).not.toContain(part)
    }
    for (const secret of [EMAIL, NONCE, 'wrong-nonce-value', '100000000000000000001', 'test0000000000000000000000']) {
      expect(log).not.toContain(secret)
    }
  })
})
