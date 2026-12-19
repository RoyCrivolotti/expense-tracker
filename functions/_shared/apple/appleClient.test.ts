import { afterEach, describe, expect, it, vi } from 'vitest'
import { base64urlDecode } from '#functions/_shared/es256.ts'
import {
  TEST_APPLE,
  TEST_NOW,
  signedLikeApple,
  testAppleKey,
  testRenewalPayload,
  testTransactionPayload,
} from '#functions/_shared/testing/appleTesting.ts'
import type { TestAppleKey } from '#functions/_shared/testing/appleTesting.ts'
import { APPLE_HOSTS, createAppleStoreClient } from './appleClient'
import type { AppleLogLine } from './appleClient'
import { APPLE_TOKEN_MAX_LIFETIME_S, appleRequestToken, importApplePrivateKey } from './appleRequestToken'
import { AppleApiError, appleFailureOf } from './appleStoreApi'
import type { AppleStoreApi } from './appleStoreApi'

interface Sent {
  url: string
  method: string
  authorization: string
  body: unknown
  signal: AbortSignal | null
}

type Answer = (sent: Sent) => Response | Promise<Response>

const json = (
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const appleError = (
  status: number,
  errorCode: number,
) => json({ errorCode, errorMessage: 'test' }, status)

const NOT_FOUND = 4040010

/** The sandbox allowed and no app id to check, so these tests see every call the client can make. */
const OPEN = { acceptSandbox: true, appAppleId: null }

interface Harness {
  api: AppleStoreApi
  sent: Sent[]
  logs: AppleLogLine[]
  key: TestAppleKey
}

async function harness(
  answer: Answer,
  extra: { timeoutMs?: number; maxHistoryPages?: number } = {},
): Promise<Harness> {
  const key = await testAppleKey()
  const sent: Sent[] = []
  const logs: AppleLogLine[] = []
  const fetcher = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const headers = new Headers(init?.headers)
    const entry: Sent = {
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? 'GET',
      authorization: headers.get('Authorization') ?? '',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? null,
    }
    sent.push(entry)
    return answer(entry)
  }
  const api = await createAppleStoreClient(
    {
      keyId: TEST_APPLE.keyId,
      issuerId: TEST_APPLE.issuerId,
      bundleId: TEST_APPLE.bundleId,
      privateKey: key.pem,
      ...OPEN,
    },
    { fetch: fetcher, now: () => TEST_NOW, log: (line) => logs.push(line), ...extra },
  )
  return { api, sent, logs, key }
}

async function transactionAnswer(fields: Parameters<typeof testTransactionPayload>[0] = {}) {
  return json({ signedTransactionInfo: await signedLikeApple(testTransactionPayload(fields)) })
}

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(part))) as Record<string, unknown>
}

async function caught(promise: Promise<unknown>): Promise<AppleApiError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppleApiError) return error
    throw error
  }
  throw new Error('expected the call to fail')
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('apple client: breaking cases', () => {
  it('refuses to build without a key, or with one that is not a P-256 signing key', async () => {
    const config = { keyId: TEST_APPLE.keyId, issuerId: TEST_APPLE.issuerId, bundleId: TEST_APPLE.bundleId, ...OPEN }
    const deps = { fetch: (() => Promise.reject(new Error('no call'))) as typeof fetch, now: () => TEST_NOW }
    await expect(createAppleStoreClient({ ...config, privateKey: '' }, deps)).rejects.toThrow(/private key/)
    await expect(createAppleStoreClient({ ...config, privateKey: '  \n ' }, deps)).rejects.toThrow(/private key/)
    await expect(createAppleStoreClient({ ...config, privateKey: 'not a key' }, deps)).rejects.toThrow(/private key/)
    // A real key, but for encryption, not signing, on another curve.
    const other = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair
    const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', other.privateKey)) as ArrayBuffer)
    const wrong = btoa(String.fromCharCode(...der))
    await expect(createAppleStoreClient({ ...config, privateKey: wrong }, deps)).rejects.toThrow(/private key/)
    const { pem } = await testAppleKey()
    for (const blank of ['keyId', 'issuerId', 'bundleId'] as const) {
      await expect(createAppleStoreClient({ ...config, privateKey: pem, [blank]: ' ' }, deps)).rejects.toThrow(
        /Apple client needs/,
      )
    }
  })

  it('a captured log holds no key, no signed token and nothing Apple answered', async () => {
    const printed: unknown[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => printed.push(args))
    }
    const transaction = await signedLikeApple(testTransactionPayload())
    let n = 0
    const outcomes = [
      () => json({ signedTransactionInfo: transaction }),
      () => new Response('unauthorized', { status: 401 }),
      () => appleError(404, NOT_FOUND),
      () => appleError(500, 5000000),
      () => {
        throw new Error(`network down for ${transaction}`)
      },
    ]
    const { api, sent, logs, key } = await harness(() => (outcomes[n++ % outcomes.length] as () => Response)())
    // The logger left out, so the console is where the lines would go.
    const quiet = await createAppleStoreClient(
      {
        keyId: TEST_APPLE.keyId,
        issuerId: TEST_APPLE.issuerId,
        bundleId: TEST_APPLE.bundleId,
        privateKey: key.pem,
        ...OPEN,
      },
      {
        fetch: () => Promise.resolve(json({ signedTransactionInfo: transaction })),
        now: () => TEST_NOW,
      },
    )
    await quiet.getTransactionInfo('2000000000000002')
    const errors: string[] = []
    for (let i = 0; i < 6; i += 1) {
      await api.getTransactionInfo('2000000000000002', { environment: 'Production' }).catch((error: unknown) => {
        errors.push(String(error), JSON.stringify(error))
      })
    }
    expect(logs.length).toBe(6)
    expect(printed.length).toBe(1)
    const everything = JSON.stringify([logs, printed, errors])
    const tokens = sent.map((s) => s.authorization.replace('Bearer ', ''))
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of tokens) {
      for (const part of token.split('.')) expect(everything).not.toContain(part)
    }
    for (const part of transaction.split('.')) expect(everything).not.toContain(part)
    for (let at = 0; at + 16 <= key.body.length; at += 1) expect(everything).not.toContain(key.body.slice(at, at + 16))
    expect(everything).not.toContain('2000000000000002')
    for (const line of logs) {
      expect(Object.keys(line).sort()).toEqual(['call', 'environment', 'errorCode', 'event', 'ms', 'outcome', 'status'])
    }
  })

  it('never signs a token that lives more than 60 minutes', async () => {
    const { api, sent, key } = await harness(() => transactionAnswer())
    await api.getTransactionInfo('2000000000000002')
    const claims = decodePart((sent[0]?.authorization.replace('Bearer ', '') ?? '').split('.')[1] as string)
    expect((claims.exp as number) - (claims.iat as number)).toBeLessThanOrEqual(60 * 60)
    const signing = await importApplePrivateKey(key.pem)
    const identity = { keyId: TEST_APPLE.keyId, issuerId: TEST_APPLE.issuerId, bundleId: TEST_APPLE.bundleId }
    await expect(appleRequestToken(signing, identity, TEST_NOW, APPLE_TOKEN_MAX_LIFETIME_S + 1)).rejects.toThrow(
      RangeError,
    )
    await expect(appleRequestToken(signing, identity, TEST_NOW, 0)).rejects.toThrow(RangeError)
    await expect(appleRequestToken(signing, identity, TEST_NOW, Number.NaN)).rejects.toThrow(RangeError)
    const longest = await appleRequestToken(signing, identity, TEST_NOW, APPLE_TOKEN_MAX_LIFETIME_S)
    const longestClaims = decodePart(longest.split('.')[1] as string)
    expect((longestClaims.exp as number) - (longestClaims.iat as number)).toBe(60 * 60)
  })

  it.each([
    [401, null, 'unauthorized'],
    [404, 4040001, 'rejected'],
    [404, 4040002, 'unavailable'],
    [404, 4040004, 'unavailable'],
    [404, 4040006, 'unavailable'],
    [404, null, 'rejected'],
    [400, 4000006, 'rejected'],
    [429, 4290000, 'rate_limited'],
    [500, 5000000, 'unavailable'],
    [500, 5000001, 'unavailable'],
    [503, null, 'unavailable'],
  ] as const)(
    'Apple %i with code %s is %s, never "not found", and asks no other environment',
    async (status, code, kind) => {
      const { api, sent } = await harness(() =>
        code === null ? new Response('', { status }) : appleError(status, code),
      )
      for (const run of [
        () => api.getTransactionInfo('2000000000000002'),
        () => api.getAllSubscriptionStatuses('2000000000000001'),
      ]) {
        const error = await caught(run())
        expect(error.kind).toBe(kind)
        expect(error.status).toBe(status)
        expect(error.errorCode).toBe(code)
        expect(appleFailureOf(error)).not.toBe('not_found')
      }
      expect(sent.every((s) => s.url.startsWith(APPLE_HOSTS.Production))).toBe(true)
    },
  )

  it('only 404 with 4040010 is "not found", and only after the sandbox says it too', async () => {
    const { api, sent } = await harness(() => appleError(404, NOT_FOUND))
    const error = await caught(api.getTransactionInfo('2000000000000002'))
    expect(error.kind).toBe('not_found')
    expect(appleFailureOf(error)).toBe('not_found')
    expect(sent.map((s) => new URL(s.url).origin)).toEqual([APPLE_HOSTS.Production, APPLE_HOSTS.Sandbox])
  })
})

describe('apple client: requests', () => {
  it('signs each request with the key: ES256 header and Apple claims, verified with the public half', async () => {
    let clock = TEST_NOW
    const key = await testAppleKey()
    const sent: string[] = []
    const answer = await transactionAnswer()
    const api = await createAppleStoreClient(
      {
        keyId: TEST_APPLE.keyId,
        issuerId: TEST_APPLE.issuerId,
        bundleId: TEST_APPLE.bundleId,
        privateKey: key.pem,
        ...OPEN,
      },
      {
        fetch: (
          _input: RequestInfo | URL,
          init?: RequestInit,
        ) => {
          sent.push(new Headers(init?.headers).get('Authorization') ?? '')
          return Promise.resolve(answer.clone())
        },
        now: () => clock,
        log: () => {},
      },
    )
    await api.getTransactionInfo('2000000000000002')
    clock += 1_000
    await api.getTransactionInfo('2000000000000002')
    expect(sent).toHaveLength(2)
    expect(sent[0]).not.toBe(sent[1])
    const [head, claims, signature] = (sent[0] as string).replace(/^Bearer /, '').split('.') as [string, string, string]
    expect(sent[0]?.startsWith('Bearer ')).toBe(true)
    expect(decodePart(head)).toEqual({ alg: 'ES256', kid: TEST_APPLE.keyId, typ: 'JWT' })
    const iat = Math.floor(TEST_NOW / 1000)
    expect(decodePart(claims)).toEqual({
      iss: TEST_APPLE.issuerId,
      iat,
      exp: iat + 300,
      aud: 'appstoreconnect-v1',
      bid: TEST_APPLE.bundleId,
    })
    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key.publicKey,
      base64urlDecode(signature),
      new TextEncoder().encode(`${head}.${claims}`),
    )
    expect(verified).toBe(true)
  })

  it('reads the key with or without its armour, and with line breaks written as backslash n', async () => {
    const key = await testAppleKey()
    const escaped = key.pem.replace(/\n/g, '\\n')
    for (const secret of [key.pem, key.body, escaped, `\n${key.pem}\n`]) {
      await expect(importApplePrivateKey(secret)).resolves.toBeDefined()
    }
    await expect(importApplePrivateKey('@@@@')).rejects.toThrow(/not base64/)
  })

  it('reads a transaction from production, and from the sandbox when production does not know it', async () => {
    const { api, sent } = await harness(async (s) =>
      s.url.startsWith(APPLE_HOSTS.Production)
        ? appleError(404, NOT_FOUND)
        : transactionAnswer({ environment: 'Sandbox' }),
    )
    const transaction = await api.getTransactionInfo('2000000000000002')
    expect(transaction).toEqual({
      transactionId: '2000000000000002',
      originalTransactionId: '2000000000000001',
      bundleId: TEST_APPLE.bundleId,
      productId: 'test_monthly',
      purchaseDate: TEST_NOW - 86_400_000,
      expiresDate: TEST_NOW + 29 * 86_400_000,
      environment: 'Sandbox',
      inAppOwnershipType: 'PURCHASED',
      appAccountToken: '00000000-0000-4000-8000-000000000001',
      revocationDate: null,
      isUpgraded: false,
      offerType: null,
      signedDate: TEST_NOW,
    })
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ['GET', `${APPLE_HOSTS.Production}/inApps/v1/transactions/2000000000000002`],
      ['GET', `${APPLE_HOSTS.Sandbox}/inApps/v1/transactions/2000000000000002`],
    ])
  })

  it('asks only the environment named, and a production answer stops there', async () => {
    const { api, sent } = await harness(() => transactionAnswer())
    await api.getTransactionInfo('2000000000000002')
    expect(sent).toHaveLength(1)
    const sandboxOnly = await harness(() => appleError(404, NOT_FOUND))
    const error = await caught(sandboxOnly.api.getTransactionInfo('2000000000000002', { environment: 'Sandbox' }))
    expect(error.kind).toBe('not_found')
    expect(sandboxOnly.sent.map((s) => new URL(s.url).origin)).toEqual([APPLE_HOSTS.Sandbox])
  })

  it('a sandbox failure after production said "not found" is that failure', async () => {
    const { api } = await harness((s) =>
      s.url.startsWith(APPLE_HOSTS.Production) ? appleError(404, NOT_FOUND) : appleError(500, 5000001),
    )
    expect((await caught(api.getTransactionInfo('2000000000000002'))).kind).toBe('unavailable')
  })

  it('reads every subscription status, with its transaction and renewal', async () => {
    const last = async (
      status: number,
      fields: Parameters<typeof testTransactionPayload>[0] = {},
    ) => ({
      originalTransactionId: fields.originalTransactionId ?? '2000000000000001',
      status,
      signedTransactionInfo: await signedLikeApple(testTransactionPayload(fields)),
      signedRenewalInfo: await signedLikeApple(
        testRenewalPayload({
          originalTransactionId: fields.originalTransactionId ?? '2000000000000001',
          autoRenewStatus: 0,
          environment: fields.environment ?? 'Production',
          gracePeriodExpiresDate: TEST_NOW + 1000,
          isInBillingRetryPeriod: true,
        }),
      ),
    })
    const body = {
      environment: 'Production',
      bundleId: TEST_APPLE.bundleId,
      appAppleId: TEST_APPLE.appAppleId,
      data: [
        {
          subscriptionGroupIdentifier: '20000001',
          lastTransactions: [
            await last(4),
            await last(5, { originalTransactionId: '2000000000000009', revocationDate: TEST_NOW - 5 }),
          ],
        },
      ],
    }
    const { api, sent } = await harness(() => json(body))
    const statuses = await api.getAllSubscriptionStatuses('2000000000000001')
    expect(sent[0]?.url).toBe(`${APPLE_HOSTS.Production}/inApps/v1/subscriptions/2000000000000001`)
    expect(statuses.environment).toBe('Production')
    expect(statuses.bundleId).toBe(TEST_APPLE.bundleId)
    expect(statuses.appAppleId).toBe(TEST_APPLE.appAppleId)
    const [group] = statuses.groups
    expect(group?.subscriptionGroupIdentifier).toBe('20000001')
    expect(group?.lastTransactions.map((t) => [t.originalTransactionId, t.status])).toEqual([
      ['2000000000000001', 4],
      ['2000000000000009', 5],
    ])
    expect(group?.lastTransactions[1]?.transaction.revocationDate).toBe(TEST_NOW - 5)
    expect(group?.lastTransactions[0]?.renewal).toEqual({
      originalTransactionId: '2000000000000001',
      autoRenewStatus: 0,
      autoRenewProductId: 'test_monthly',
      gracePeriodExpiresDate: TEST_NOW + 1000,
      isInBillingRetryPeriod: true,
      signedDate: TEST_NOW,
    })
    const sandboxBody = {
      environment: 'Sandbox',
      bundleId: TEST_APPLE.bundleId,
      data: [
        { subscriptionGroupIdentifier: '20000001', lastTransactions: [await last(1, { environment: 'Sandbox' })] },
      ],
    }
    const sandbox = await harness(() => json(sandboxBody))
    const fromSandbox = await sandbox.api.getAllSubscriptionStatuses('2000000000000001', { environment: 'Sandbox' })
    expect([fromSandbox.environment, fromSandbox.appAppleId]).toEqual(['Sandbox', null])
  })

  it('walks every page of the transaction history with the same filters, refunded and replaced periods included', async () => {
    const page = async (
      fields: Parameters<typeof testTransactionPayload>[0][],
      more: object,
    ) => ({
      environment: 'Production',
      bundleId: TEST_APPLE.bundleId,
      signedTransactions: await Promise.all(fields.map((f) => signedLikeApple(testTransactionPayload(f)))),
      ...more,
    })
    const pages = [
      await page([{ transactionId: '1' }, { transactionId: '2', revocationDate: TEST_NOW - 5 }], {
        hasMore: true,
        revision: 'r+1/a',
      }),
      await page([{ transactionId: '3', revocationDate: TEST_NOW - 4, isUpgraded: true }], {
        hasMore: false,
        revision: 'r2',
      }),
    ]
    let n = 0
    const { api, sent } = await harness(() => json(pages[n++]))
    const query = { transactionId: '2000000000000001', purchasedBefore: TEST_NOW }
    const history = await api.getTransactionHistory(query)
    expect(history.map((t) => [t.transactionId, t.revocationDate, t.isUpgraded])).toEqual([
      ['1', null, false],
      ['2', TEST_NOW - 5, false],
      ['3', TEST_NOW - 4, true],
    ])
    const path = `/inApps/v2/history/2000000000000001?productType=AUTO_RENEWABLE&endDate=${TEST_NOW}`
    expect(sent.map((s) => [s.method, s.url.replace(APPLE_HOSTS.Production, '')])).toEqual([
      ['GET', path],
      ['GET', `${path}&revision=r%2B1%2Fa`],
    ])
  })

  it('a transaction history cut short, from elsewhere or of another shape is an error, never a short answer', async () => {
    const top = { environment: 'Sandbox', bundleId: TEST_APPLE.bundleId, signedTransactions: [], hasMore: false }
    for (const [fields, kind, calls] of [
      [{ hasMore: true, revision: 'r' }, 'malformed', 3],
      [{ hasMore: true }, 'malformed', 1],
      [{ signedTransactions: undefined }, 'malformed', 1],
      [{ environment: 'Production' }, 'mismatch', 1],
      [{ bundleId: 'com.example.other' }, 'mismatch', 1],
    ] as const) {
      const { api, sent } = await harness(() => json({ ...top, ...fields }), { maxHistoryPages: 3 })
      const query = { transactionId: '2000000000000001', purchasedBefore: TEST_NOW }
      const error = await caught(api.getTransactionHistory(query, { environment: 'Sandbox' }))
      expect([error.kind, sent.length], JSON.stringify(fields)).toEqual([kind, calls])
      expect(sent[0]?.url.startsWith(APPLE_HOSTS.Sandbox)).toBe(true)
    }
  })

  it('walks every page of the notification history with the same body, and stops at the page limit', async () => {
    const notification = async (n: number) => ({
      signedPayload: await signedLikeApple({
        notificationType: n === 0 ? 'TEST' : 'DID_RENEW',
        ...(n === 0 ? {} : { subtype: 'BILLING_RECOVERY' }),
        notificationUUID: `00000000-0000-4000-8000-00000000000${n}`,
        signedDate: TEST_NOW + n,
        data:
          n === 0
            ? { bundleId: TEST_APPLE.bundleId, environment: 'Production' }
            : {
                bundleId: TEST_APPLE.bundleId,
                environment: 'Production',
                signedTransactionInfo: await signedLikeApple(
                  testTransactionPayload({ originalTransactionId: `200000000000000${n}` }),
                ),
              },
      }),
    })
    const pages = [
      { notificationHistory: [await notification(0), await notification(1)], hasMore: true, paginationToken: 'p+1/a' },
      { notificationHistory: [await notification(2)], hasMore: true, paginationToken: 'p2' },
      { notificationHistory: [await notification(3)], hasMore: false },
    ]
    let page = 0
    const { api, sent } = await harness(() => json(pages[page++]))
    const query = { startDate: TEST_NOW - 86_400_000, endDate: TEST_NOW, onlyFailures: true }
    const history = await api.getNotificationHistory(query)
    expect(history.truncated).toBe(false)
    expect(history.notifications.map((n) => [n.notificationType, n.subtype, n.originalTransactionId])).toEqual([
      ['TEST', null, null],
      ['DID_RENEW', 'BILLING_RECOVERY', '2000000000000001'],
      ['DID_RENEW', 'BILLING_RECOVERY', '2000000000000002'],
      ['DID_RENEW', 'BILLING_RECOVERY', '2000000000000003'],
    ])
    expect(history.notifications[0]).toEqual({
      notificationUUID: '00000000-0000-4000-8000-000000000000',
      notificationType: 'TEST',
      subtype: null,
      signedDate: TEST_NOW,
      bundleId: TEST_APPLE.bundleId,
      environment: 'Production',
      originalTransactionId: null,
    })
    expect(sent.map((s) => [s.method, s.url.replace(APPLE_HOSTS.Production, '')])).toEqual([
      ['POST', '/inApps/v1/notifications/history'],
      ['POST', '/inApps/v1/notifications/history?paginationToken=p%2B1%2Fa'],
      ['POST', '/inApps/v1/notifications/history?paginationToken=p2'],
    ])
    for (const s of sent) expect(s.body).toEqual(query)

    let endless = 0
    const capped = await harness(
      () => json({ notificationHistory: [], hasMore: true, paginationToken: `p${endless++}` }),
      { maxHistoryPages: 3 },
    )
    const stopped = await capped.api.getNotificationHistory(
      { startDate: 1, endDate: 2, transactionId: '2000000000000001' },
      { environment: 'Sandbox' },
    )
    expect(stopped).toEqual({ notifications: [], truncated: true })
    expect(capped.sent).toHaveLength(3)
    expect(capped.sent[0]?.url.startsWith(APPLE_HOSTS.Sandbox)).toBe(true)
    expect(capped.sent[0]?.body).toEqual({ startDate: 1, endDate: 2, transactionId: '2000000000000001' })
  })

  it('refuses a history query with both a transaction and a type, as Apple does, without calling', async () => {
    const { api, sent } = await harness(() => json({}))
    await expect(
      api.getNotificationHistory({ startDate: 1, endDate: 2, transactionId: '1', notificationType: 'REFUND' }),
    ).rejects.toThrow(TypeError)
    const typed = await harness(() => json({ notificationHistory: [], hasMore: false }))
    await typed.api.getNotificationHistory({ startDate: 1, endDate: 2, notificationType: 'REFUND' })
    expect(typed.sent[0]?.body).toEqual({ startDate: 1, endDate: 2, notificationType: 'REFUND' })
    expect(sent).toHaveLength(0)
  })

  it('requests a test notification from the environment named', async () => {
    const { api, sent } = await harness(() => json({ testNotificationToken: 'test-token-1' }))
    expect(await api.requestTestNotification()).toBe('test-token-1')
    expect(await api.requestTestNotification({ environment: 'Sandbox' })).toBe('test-token-1')
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ['POST', `${APPLE_HOSTS.Production}/inApps/v1/notifications/test`],
      ['POST', `${APPLE_HOSTS.Sandbox}/inApps/v1/notifications/test`],
    ])
  })

  it('stamps a subscription with a tag by its original transaction id, in the environment given', async () => {
    const { api, sent } = await harness(() => new Response(null, { status: 200 }))
    await api.setAppAccountToken('2000000000000001', '00000000-0000-4000-8000-000000000002', 'Sandbox')
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([
      [
        'PUT',
        `${APPLE_HOSTS.Sandbox}/inApps/v1/transactions/2000000000000001/appAccountToken`,
        { appAccountToken: '00000000-0000-4000-8000-000000000002' },
      ],
    ])
    await expect(api.setAppAccountToken('2000000000000001', 'not-a-uuid', 'Production')).rejects.toThrow(TypeError)
    const refused = await harness(() => appleError(404, 4040005))
    const error = await caught(
      refused.api.setAppAccountToken('2000000000000001', '00000000-0000-4000-8000-000000000002', 'Production'),
    )
    expect(error.kind).toBe('rejected')
    expect(refused.sent).toHaveLength(1)
  })

  it("never follows a redirect, and refuses an environment that is not one of Apple's two", async () => {
    const redirects: (string | undefined)[] = []
    const key = await testAppleKey()
    const answer = await transactionAnswer()
    const api = await createAppleStoreClient(
      {
        keyId: TEST_APPLE.keyId,
        issuerId: TEST_APPLE.issuerId,
        bundleId: TEST_APPLE.bundleId,
        privateKey: key.pem,
        ...OPEN,
      },
      {
        fetch: (
          _input: RequestInfo | URL,
          init?: RequestInit,
        ) => {
          redirects.push(init?.redirect)
          return Promise.resolve(answer.clone())
        },
        now: () => TEST_NOW,
        log: () => {},
      },
    )
    await api.getTransactionInfo('2000000000000002')
    expect(redirects).toEqual(['manual'])
    for (const environment of ['__proto__', 'toString', 'https://example.test', 'production']) {
      await expect(
        api.getTransactionInfo('2000000000000002', { environment: environment as 'Production' }),
      ).rejects.toThrow(TypeError)
    }
    expect(redirects).toHaveLength(1)
  })

  it('refuses a redirect without following it, and names neither where it pointed nor the token', async () => {
    const elsewhere = 'https://elsewhere.example/collect'
    const { api, sent, logs } = await harness(
      () => new Response(null, { status: 302, headers: { Location: elsewhere } }),
    )

    const error = await caught(api.getTransactionInfo('2000000000000002'))

    expect(error).toMatchObject({ kind: 'rejected', status: 302 })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url.startsWith(APPLE_HOSTS.Production)).toBe(true)
    const said = `${error.message} ${JSON.stringify(logs)}`
    expect(said).not.toContain(elsewhere)
    expect(said).not.toContain((sent[0]?.authorization ?? '').replace('Bearer ', ''))
    expect(logs).toMatchObject([{ outcome: 'rejected', status: 302 }])
  })

  it('puts nothing but a digit string into a path', async () => {
    const { api, sent } = await harness(() => json({}))
    for (const id of ['../subscriptions/1', '', '12a', '1'.repeat(65), ' 1']) {
      await expect(api.getTransactionInfo(id)).rejects.toThrow(TypeError)
      await expect(api.getAllSubscriptionStatuses(id)).rejects.toThrow(TypeError)
      await expect(api.setAppAccountToken(id, '00000000-0000-4000-8000-000000000002', 'Production')).rejects.toThrow(
        TypeError,
      )
      await expect(api.getTransactionHistory({ transactionId: id, purchasedBefore: 1 })).rejects.toThrow(TypeError)
      await expect(api.getNotificationHistory({ startDate: 1, endDate: 2, transactionId: id })).rejects.toThrow(
        TypeError,
      )
    }
    expect(sent).toHaveLength(0)
  })

  it('gives up after five seconds and says it timed out', async () => {
    const { api, logs, sent } = await harness(
      (s) =>
        new Promise<Response>((_resolve, reject) => {
          s.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = caught(api.getTransactionInfo('2000000000000002', { environment: 'Production' }))
    // The clock starts once the request is out, after the token is signed.
    while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(logs).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    const error = await pending
    expect([error.kind, error.status]).toEqual(['timeout', 0])
    expect(logs[0]?.outcome).toBe('timeout')
  })

  it('a network failure is "unavailable", and a 429 carries when to retry', async () => {
    const down = await harness(() => {
      throw new TypeError('fetch failed')
    })
    expect((await caught(down.api.getTransactionInfo('2000000000000002'))).kind).toBe('unavailable')
    const limited = await harness(() =>
      json({ errorCode: 4290000, errorMessage: 'test' }, 429, { 'Retry-After': String(TEST_NOW + 60_000) }),
    )
    const error = await caught(limited.api.getTransactionInfo('2000000000000002'))
    expect([error.kind, error.retryAt]).toEqual(['rate_limited', TEST_NOW + 60_000])
    const unlabelled = await harness(() => appleError(429, 4290000))
    expect((await caught(unlabelled.api.getTransactionInfo('2000000000000002'))).retryAt).toBeNull()
  })

  it.each([
    ['not JSON', () => new Response('<html>', { status: 200 })],
    ['a JSON array', () => json([])],
    ['no signed transaction', () => json({})],
    ['a JWS of two parts', () => json({ signedTransactionInfo: 'a.b' })],
    ['a JWS whose middle is not JSON', () => json({ signedTransactionInfo: 'a.bm90IGpzb24.c' })],
  ])('an answer that is %s is "malformed"', async (_label, answer) => {
    const { api } = await harness(answer)
    expect((await caught(api.getTransactionInfo('2000000000000002'))).kind).toBe('malformed')
  })

  it('a status answer missing its lists or with an unknown status is "malformed"', async () => {
    const good = {
      originalTransactionId: '2000000000000001',
      status: 1,
      signedTransactionInfo: await signedLikeApple(testTransactionPayload()),
      signedRenewalInfo: await signedLikeApple(testRenewalPayload()),
    }
    const base = { environment: 'Production', bundleId: TEST_APPLE.bundleId }
    for (const body of [
      base,
      { ...base, data: [{ subscriptionGroupIdentifier: '1' }] },
      { ...base, data: [{ subscriptionGroupIdentifier: '1', lastTransactions: [{ ...good, status: 6 }] }] },
      { ...base, environment: 'Xcode', data: [] },
    ]) {
      const { api } = await harness(() => json(body))
      expect((await caught(api.getAllSubscriptionStatuses('2000000000000001'))).kind).toBe('malformed')
    }
    const history = await harness(() => json({ hasMore: false }))
    expect((await caught(history.api.getNotificationHistory({ startDate: 1, endDate: 2 }))).kind).toBe('malformed')
  })
})
