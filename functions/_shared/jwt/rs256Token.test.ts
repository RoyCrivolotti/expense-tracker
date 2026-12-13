// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIdp, generateKeyPair, type Idp } from '../testing/accessIdp'
import { verifyRs256Token, type KeyForKid, type TokenRules } from './rs256Token'

const NOW = 1_800_000_000
const ISSUER = 'https://issuer.example'
const AUDIENCE = 'app-one'

const RULES: TokenRules = {
  issuers: [ISSUER],
  audiences: [AUDIENCE],
  checkIssuedAt: true,
  logAs: 'test: refused a token',
}

let idp: Idp
let keyFor: KeyForKid

beforeAll(async () => {
  idp = await createIdp('key-1')
})

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  keyFor = vi.fn((kid: string) => Promise.resolve(kid === 'key-1' ? idp.keyPair.publicKey : null))
})

const claims = (over: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: AUDIENCE,
  sub: 'person-1',
  iat: NOW - 5,
  exp: NOW + 600,
  ...over,
})

const verify = (
  token: string,
  rules: TokenRules = RULES,
) => verifyRs256Token(token, keyFor, rules, NOW)

const refused = async (
  token: string,
  rules: TokenRules = RULES,
) =>
  verify(token, rules).then(
    () => null,
    (error: { status: number; message: string }) => ({ status: error.status, message: error.message }),
  )

describe('a token signed by a key of the set, for these rules', () => {
  it('gives back its claims', async () => {
    expect(await verify(await idp.sign(claims({ extra: 'kept' })))).toMatchObject({ sub: 'person-1', extra: 'kept' })
  })

  it('may come from any of the issuers the rules accept', async () => {
    const rules = { ...RULES, issuers: ['other.example', ISSUER] }

    expect(await verify(await idp.sign(claims({ iss: 'other.example' })), rules)).toMatchObject({ sub: 'person-1' })
    expect(await refused(await idp.sign(claims({ iss: 'third.example' })), rules)).toMatchObject({ status: 401 })
  })

  it('may be for any of the audiences the rules accept', async () => {
    const rules = { ...RULES, audiences: ['app-two', AUDIENCE] }

    expect(await verify(await idp.sign(claims({ aud: ['x', AUDIENCE] })), rules)).toMatchObject({ sub: 'person-1' })
    expect(await refused(await idp.sign(claims({ aud: ['x'] })), rules)).toMatchObject({ status: 401 })
  })
})

describe('the time it was issued', () => {
  it('is refused when it is more than a minute in the future', async () => {
    expect(await refused(await idp.sign(claims({ iat: NOW + 61 })))).toMatchObject({ status: 401 })
    expect(await verify(await idp.sign(claims({ iat: NOW + 60 })))).toMatchObject({ sub: 'person-1' })
  })

  it('must be a number when the rules check it', async () => {
    expect(await refused(await idp.sign(claims({ iat: undefined })))).toMatchObject({ status: 401 })
    expect(await refused(await idp.sign(claims({ iat: 'now' })))).toMatchObject({ status: 401 })
  })

  it('is not read when the rules leave it out, as for Access tokens', async () => {
    const rules = { ...RULES, checkIssuedAt: false }

    expect(await verify(await idp.sign(claims({ iat: NOW + 3600 })), rules)).toMatchObject({ sub: 'person-1' })
    expect(await verify(await idp.sign(claims({ iat: undefined })), rules)).toMatchObject({ sub: 'person-1' })
  })
})

describe('a token refused before any key is looked up', () => {
  it.each(['none', 'HS256', 'RS384', 'rs256'])('says its alg is %j', async (alg) => {
    const options = alg === 'none' ? { alg, signature: '' } : { alg }

    expect(await refused(await idp.sign(claims(), options))).toMatchObject({ status: 401 })
    expect(keyFor).not.toHaveBeenCalled()
  })
})

describe('a token whose key the set does not hold', () => {
  it('is refused, whatever it is signed with', async () => {
    const stranger = await generateKeyPair()

    expect(await refused(await idp.sign(claims(), { kid: 'key-9' }))).toMatchObject({ status: 401 })
    expect(await refused(await idp.sign(claims(), { kid: 'key-9', key: stranger.privateKey }))).toMatchObject({
      status: 401,
    })
    expect(keyFor).toHaveBeenCalledWith('key-9')
  })
})

describe('a refusal', () => {
  it('is the same 401 to the caller, and the reason goes to the log under the rules’ label without the token', async () => {
    const warn = vi.mocked(console.warn)
    const token = await idp.sign(claims({ exp: NOW - 61 }))

    expect(await refused(token)).toEqual({ status: 401, message: 'Not authenticated' })
    expect(warn).toHaveBeenCalledWith('test: refused a token: token expired')
    expect(warn.mock.calls.flat().join(' ')).not.toContain(token.split('.')[2])
  })
})
