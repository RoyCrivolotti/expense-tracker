/**
 * Test material for the Apple client, all made at run time: a key pair generated per call, and Apple-shaped signed
 * payloads signed in the test with a throwaway key. Nothing token- or key-shaped is ever written into the repo, since a
 * secret scanner reads a literal one as a live secret.
 */
import { signEs256Jwt } from '#functions/_shared/es256.ts'

/** Visibly fake settings. */
export const TEST_APPLE = {
  keyId: 'TESTKEYID0',
  issuerId: '00000000-0000-4000-8000-00000000a001',
  bundleId: 'com.example.keel.test',
  appAppleId: 1000000001,
  productIds: ['test_monthly', 'test_yearly'],
} as const

export interface TestAppleKey {
  /** The private key as App Store Connect hands it over: PKCS#8 in PEM armour. */
  pem: string
  /** The same key's base64 body, which a log must never contain any part of. */
  body: string
  publicKey: CryptoKey
}

const armour = (word: 'BEGIN' | 'END') => `${'-'.repeat(5)}${word} ${['PRIVATE', 'KEY'].join(' ')}${'-'.repeat(5)}`

export async function testAppleKey(): Promise<TestAppleKey> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer)
  let binary = ''
  for (const b of der) binary += String.fromCharCode(b)
  const body = btoa(binary)
  const lines = body.match(/.{1,64}/g) ?? []
  return { pem: [armour('BEGIN'), ...lines, armour('END')].join('\n'), body, publicKey: pair.publicKey }
}

let signer: Promise<CryptoKey> | null = null

/** A JWS in Apple's shape around `payload`. Its signature is real but by a key of the test's, which nothing checks. */
export async function signedLikeApple(payload: object): Promise<string> {
  signer ??= crypto.subtle
    .generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    .then((pair) => (pair as CryptoKeyPair).privateKey)
  return signEs256Jwt(await signer, { alg: 'ES256' }, payload)
}

/** A fixed moment, 2026-03-31 23:59:00 UTC, so nothing depends on today's date. */
export const TEST_NOW = Date.UTC(2026, 2, 31, 23, 59, 0)

export interface TestTransactionFields {
  transactionId?: string
  originalTransactionId?: string
  bundleId?: string
  productId?: string
  purchaseDate?: number
  expiresDate?: number
  environment?: 'Production' | 'Sandbox'
  inAppOwnershipType?: string
  appAccountToken?: string
  revocationDate?: number
  isUpgraded?: boolean
  offerType?: number
  signedDate?: number
}

export function testTransactionPayload(fields: TestTransactionFields = {}): Record<string, unknown> {
  return {
    transactionId: '2000000000000002',
    originalTransactionId: '2000000000000001',
    bundleId: TEST_APPLE.bundleId,
    productId: TEST_APPLE.productIds[0],
    purchaseDate: TEST_NOW - 86_400_000,
    expiresDate: TEST_NOW + 29 * 86_400_000,
    environment: 'Production',
    inAppOwnershipType: 'PURCHASED',
    appAccountToken: '00000000-0000-4000-8000-000000000001',
    signedDate: TEST_NOW,
    type: 'Auto-Renewable Subscription',
    ...fields,
  }
}

export function testRenewalPayload(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    originalTransactionId: '2000000000000001',
    autoRenewStatus: 1,
    autoRenewProductId: TEST_APPLE.productIds[0],
    productId: TEST_APPLE.productIds[0],
    environment: 'Production',
    signedDate: TEST_NOW,
    ...fields,
  }
}
