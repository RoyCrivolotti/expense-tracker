// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64urlDecode } from '#functions/_shared/es256.ts'
import { testAppleKey, type TestAppleKey } from '#functions/_shared/testing/appleTesting.ts'
import { appleClientSecret } from './appleClientSecret'
import type { AppleSettings } from './providerSettings'

/** A fixed moment, so nothing depends on today's date. */
const NOW_MS = Date.UTC(2026, 2, 31, 12, 0, 30, 750)

let key: TestAppleKey
let settings: AppleSettings
let logged: string[]

beforeAll(async () => {
  key = await testAppleKey()
})

beforeEach(() => {
  settings = {
    servicesId: 'com.example.keel.web',
    teamId: 'TESTTEAM01',
    keyId: 'TESTKEY001',
    privateKey: key.pem,
    audiences: ['com.example.keel.web'],
  }
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

const decodePart = (part: string) => JSON.parse(new TextDecoder().decode(base64urlDecode(part))) as unknown

describe("Apple's client secret", () => {
  it("verifies against the public half of the server's key", async () => {
    const [header, claims, signature] = (await appleClientSecret(settings, NOW_MS)).split('.') as [
      string,
      string,
      string,
    ]
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key.publicKey,
      base64urlDecode(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    )

    expect(valid).toBe(true)
  })

  it('says who signed it and for whom, and lives five minutes', async () => {
    const [header, claims] = (await appleClientSecret(settings, NOW_MS)).split('.') as [string, string]
    const iat = Math.floor(NOW_MS / 1000)

    expect(decodePart(header)).toEqual({ alg: 'ES256', kid: 'TESTKEY001' })
    expect(decodePart(claims)).toEqual({
      iss: 'TESTTEAM01',
      sub: 'com.example.keel.web',
      aud: 'https://appleid.apple.com',
      iat,
      exp: iat + 300,
    })
  })

  it('takes the key with its armour, without it, or with its line breaks written as \\n', async () => {
    const flat = key.pem.replace(/\n/g, '\\n')

    for (const privateKey of [key.pem, key.body, flat]) {
      expect(await appleClientSecret({ ...settings, privateKey }, NOW_MS)).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/)
    }
  })

  it('answers 503 naming APPLE_PRIVATE_KEY when the key cannot be read, and never repeats it', async () => {
    const broken = key.body.slice(0, 40)

    for (const privateKey of [broken, '%%%', ' ']) {
      await expect(appleClientSecret({ ...settings, privateKey }, NOW_MS)).rejects.toMatchObject({
        status: 503,
        message: expect.stringContaining('APPLE_PRIVATE_KEY') as unknown,
      })
    }
    const said = logged.join('\n')
    expect(said).toContain('APPLE_PRIVATE_KEY')
    expect(said).not.toContain(broken)
  })
})
