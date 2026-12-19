import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  TEST_APPLE,
  TEST_NOW,
  signedLikeApple,
  testAppleKey,
  testRenewalPayload,
  testTransactionPayload,
} from '#functions/_shared/testing/appleTesting.ts'
import * as clientModule from './appleClient'
import { APPLE_HOSTS, createAppleStoreClient } from './appleClient'
import type { AppleClientConfig } from './appleClient'
import * as payloads from './applePayloads'
import { AppleApiError, appleFailureOf } from './appleStoreApi'

const json = (
  value: unknown,
  status = 200,
) => new Response(JSON.stringify(value), { status })

async function client(
  answer: (url: string) => Response | Promise<Response>,
  config: Partial<AppleClientConfig> = {},
) {
  const { pem } = await testAppleKey()
  const asked: string[] = []
  const api = await createAppleStoreClient(
    {
      keyId: TEST_APPLE.keyId,
      issuerId: TEST_APPLE.issuerId,
      bundleId: TEST_APPLE.bundleId,
      privateKey: pem,
      acceptSandbox: true,
      appAppleId: TEST_APPLE.appAppleId,
      ...config,
    },
    {
      fetch: ((input: string) => {
        asked.push(new URL(input).origin)
        return Promise.resolve(answer(input))
      }) as unknown as typeof fetch,
      now: () => TEST_NOW,
      log: () => {},
    },
  )
  return { api, asked }
}

async function failure(promise: Promise<unknown>): Promise<AppleApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  if (error instanceof AppleApiError) return error
  throw new Error(`expected an AppleApiError, got ${String(error)}`)
}

const transactionAnswer = async (fields: Parameters<typeof testTransactionPayload>[0] = {}) =>
  json({ signedTransactionInfo: await signedLikeApple(testTransactionPayload(fields)) })

async function statusesAnswer(
  top: Record<string, unknown> = {},
  fields: Parameters<typeof testTransactionPayload>[0] = {},
  renewal: Record<string, unknown> = {},
) {
  return json({
    environment: 'Production',
    bundleId: TEST_APPLE.bundleId,
    appAppleId: TEST_APPLE.appAppleId,
    data: [
      {
        subscriptionGroupIdentifier: '20000001',
        lastTransactions: [
          {
            originalTransactionId: '2000000000000001',
            status: 1,
            signedTransactionInfo: await signedLikeApple(testTransactionPayload(fields)),
            signedRenewalInfo: await signedLikeApple(testRenewalPayload(renewal)),
          },
        ],
      },
    ],
    ...top,
  })
}

/** Every TypeScript file of the repo outside node_modules, with its path from the root. */
function sourceFiles(
  dir: string,
  root: string,
  out: string[] = [],
): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.') || name === 'dist' || name === 'coverage') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, root, out)
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) out.push(path.relative(root, full))
  }
  return out
}

describe("Apple's answers are read without a signature check only inside the client", () => {
  it('nothing but the client imports the reader', () => {
    const root = path.resolve(import.meta.dirname, '../../..')
    const importers = sourceFiles(root, root).filter((file) =>
      /(from|import)\s+['"][^'"]*applePayloads(\.ts)?['"]|(import|require)\(\s*['"][^'"]*applePayloads/.test(
        readFileSync(path.join(root, file), 'utf8'),
      ),
    )
    expect(importers.sort()).toEqual([
      'functions/_shared/apple/appleAnswers.test.ts',
      'functions/_shared/apple/appleClient.ts',
    ])
    // Nor does the client pass them on.
    expect(readFileSync(path.join(root, 'functions/_shared/apple/appleClient.ts'), 'utf8')).not.toMatch(
      /export\s*(\*|\{[^}]*\})\s*from\s*['"]\.\/applePayloads/,
    )
    for (const name of Object.keys(clientModule)) expect(name).not.toMatch(/FromAppleAnswer$/)
  })

  it('every export says it reads an answer from Apple and takes the endpoint answer, not a signed payload', () => {
    const names = Object.keys(payloads)
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) expect(name).toMatch(/FromAppleAnswer$/)
  })

  it("a notification body (Apple's webhook shape) is not something any export reads", async () => {
    const forged = await signedLikeApple({
      notificationType: 'SUBSCRIBED',
      notificationUUID: '00000000-0000-4000-8000-000000000009',
      signedDate: TEST_NOW,
      data: { bundleId: TEST_APPLE.bundleId, environment: 'Production' },
    })
    const from = { host: 'Production', bundleId: TEST_APPLE.bundleId, appAppleId: null } as const
    for (const read of Object.values(payloads) as ((
      answer: unknown,
      from: unknown,
    ) => unknown)[]) {
      expect(() => read({ signedPayload: forged }, from)).toThrow(AppleApiError)
      expect(() => read(forged, from)).toThrow(AppleApiError)
    }
  })
})

describe("Apple's retryable errors are 'try again', never final", () => {
  it.each([
    [404, 4040002],
    [404, 4040004],
    [404, 4040006],
    [500, 5000001],
    [500, 5000000],
    [429, 4290000],
  ])('%i with %i means try again', async (status, errorCode) => {
    const { api } = await client(() => json({ errorCode, errorMessage: 'test' }, status))
    const error = await failure(api.getAllSubscriptionStatuses('2000000000000001'))
    expect(appleFailureOf(error)).toBe('try_again')
    expect(error.kind).not.toBe('not_found')
    expect(error.kind).not.toBe('rejected')
  })

  it.each([
    [404, 4040010, 'not_found'],
    [404, 4040001, 'refused'],
    [404, 4040003, 'refused'],
    [404, 4040005, 'refused'],
    [400, 4000006, 'refused'],
    [401, null, 'refused'],
  ] as const)('%i with %s means %s', async (status, errorCode, meaning) => {
    const { api } = await client(() => json({ errorCode, errorMessage: 'test' }, status), { acceptSandbox: false })
    expect(appleFailureOf(await failure(api.getAllSubscriptionStatuses('2000000000000001')))).toBe(meaning)
  })

  it('a timeout, a network failure, a malformed or a mismatched answer is never "not found"', () => {
    for (const kind of ['timeout', 'unavailable', 'rate_limited'] as const) {
      expect(appleFailureOf(new AppleApiError(kind, 0))).toBe('try_again')
    }
    for (const kind of ['malformed', 'mismatch', 'unauthorized', 'rejected'] as const) {
      expect(appleFailureOf(new AppleApiError(kind, 200))).toBe('refused')
    }
  })

  it('anything that is not an Apple error is thrown on, not classified', () => {
    expect(() => appleFailureOf(new TypeError('bug'))).toThrow(TypeError)
  })
})

describe('the sandbox is asked only while the setting allows it', () => {
  it('with the setting off, "not found" in production is the answer and the sandbox is never asked', async () => {
    const { api, asked } = await client(
      (url) =>
        url.startsWith(APPLE_HOSTS.Production)
          ? json({ errorCode: 4040010 }, 404)
          : transactionAnswer({ environment: 'Sandbox' }),
      { acceptSandbox: false },
    )
    expect((await failure(api.getTransactionInfo('2000000000000002'))).kind).toBe('not_found')
    expect((await failure(api.getAllSubscriptionStatuses('2000000000000002'))).kind).toBe('not_found')
    expect(asked).toEqual([APPLE_HOSTS.Production, APPLE_HOSTS.Production])
  })

  it('with the setting off, a call naming the sandbox is refused before anything is sent', async () => {
    const { api, asked } = await client(() => transactionAnswer({ environment: 'Sandbox' }), { acceptSandbox: false })
    const sandbox = { environment: 'Sandbox' } as const
    await expect(api.getTransactionInfo('2000000000000002', sandbox)).rejects.toThrow(/sandbox/)
    await expect(api.getAllSubscriptionStatuses('2000000000000002', sandbox)).rejects.toThrow(/sandbox/)
    await expect(
      api.getTransactionHistory({ transactionId: '2000000000000002', purchasedBefore: 1 }, sandbox),
    ).rejects.toThrow(/sandbox/)
    await expect(api.getNotificationHistory({ startDate: 1, endDate: 2 }, sandbox)).rejects.toThrow(/sandbox/)
    await expect(api.requestTestNotification(sandbox)).rejects.toThrow(/sandbox/)
    await expect(
      api.setAppAccountToken('2000000000000001', '00000000-0000-4000-8000-000000000001', 'Sandbox'),
    ).rejects.toThrow(/sandbox/)
    expect(asked).toEqual([])
  })

  it('with the setting on, a sandbox answer is marked by the host that gave it', async () => {
    const { api, asked } = await client((url) =>
      url.startsWith(APPLE_HOSTS.Production)
        ? json({ errorCode: 4040010 }, 404)
        : transactionAnswer({ environment: 'Sandbox' }),
    )
    const transaction = await api.getTransactionInfo('2000000000000002')
    expect(transaction.environment).toBe('Sandbox')
    expect(asked).toEqual([APPLE_HOSTS.Production, APPLE_HOSTS.Sandbox])
  })
})

describe('an answer must match the host that gave it and this app', () => {
  it.each([
    ['a sandbox transaction from the production host', { environment: 'Sandbox' }],
    ['another app', { bundleId: 'com.example.other' }],
  ] as const)('Get Transaction Info: %s is a mismatch, never a purchase', async (_label, fields) => {
    const { api } = await client(() => transactionAnswer(fields))
    expect((await failure(api.getTransactionInfo('2000000000000002'))).kind).toBe('mismatch')
  })

  it('a production transaction from the sandbox host is a mismatch', async () => {
    const { api } = await client(() => transactionAnswer({ environment: 'Production' }))
    const error = await failure(api.getTransactionInfo('2000000000000002', { environment: 'Sandbox' }))
    expect(error.kind).toBe('mismatch')
  })

  it.each([
    ['the answer names the sandbox', { environment: 'Sandbox' }, {}, {}],
    ['the answer names another app', { bundleId: 'com.example.other' }, {}, {}],
    ['the answer names another app id', { appAppleId: 1000000002 }, {}, {}],
    ['a transaction names the sandbox', {}, { environment: 'Sandbox' }, {}],
    ['a transaction names another app', {}, { bundleId: 'com.example.other' }, {}],
    ['a renewal names the sandbox', {}, {}, { environment: 'Sandbox' }],
  ] as const)('Get All Subscription Statuses: %s', async (_label, top, fields, renewal) => {
    const { api } = await client(() => statusesAnswer(top, fields, renewal))
    expect((await failure(api.getAllSubscriptionStatuses('2000000000000001'))).kind).toBe('mismatch')
  })

  it('an answer with no app id, or a client with none set, is not a mismatch on that alone', async () => {
    const noId = await client(() => statusesAnswer({ appAppleId: undefined }))
    await expect(noId.api.getAllSubscriptionStatuses('2000000000000001')).resolves.toBeDefined()
    const unset = await client(() => statusesAnswer({ appAppleId: 1000000002 }), { appAppleId: null })
    await expect(unset.api.getAllSubscriptionStatuses('2000000000000001')).resolves.toBeDefined()
  })

  it('a notification in the history for another app or environment is a mismatch', async () => {
    for (const data of [
      { bundleId: 'com.example.other', environment: 'Production' },
      { bundleId: TEST_APPLE.bundleId, environment: 'Sandbox' },
    ]) {
      const signedPayload = await signedLikeApple({
        notificationType: 'TEST',
        notificationUUID: '00000000-0000-4000-8000-000000000001',
        signedDate: TEST_NOW,
        data,
      })
      const { api } = await client(() => json({ notificationHistory: [{ signedPayload }], hasMore: false }))
      expect((await failure(api.getNotificationHistory({ startDate: 1, endDate: 2 }))).kind).toBe('mismatch')
    }
  })

  it('a subscription transaction with no expiry date is malformed, not one that never ends', async () => {
    const { api } = await client(() =>
      transactionAnswer({ expiresDate: undefined } as unknown as Parameters<typeof testTransactionPayload>[0]),
    )
    expect((await failure(api.getTransactionInfo('2000000000000002'))).kind).toBe('malformed')
  })
})

describe('the offer a transaction was bought with', () => {
  it('is read as Apple gives it, an introductory offer as 1, in both calls that answer a transaction', async () => {
    const { api } = await client((url) =>
      url.includes('/subscriptions/') ? statusesAnswer({}, { offerType: 1 }) : transactionAnswer({ offerType: 1 }),
    )
    expect((await api.getTransactionInfo('2000000000000002')).offerType).toBe(1)
    const statuses = await api.getAllSubscriptionStatuses('2000000000000002')
    expect(statuses.groups[0]?.lastTransactions[0]?.transaction.offerType).toBe(1)
  })

  it('is null for a transaction bought at the full price, and kept as it is for another kind of offer', async () => {
    const { api: full } = await client(() => transactionAnswer())
    expect((await full.getTransactionInfo('2000000000000002')).offerType).toBeNull()
    const { api: code } = await client(() => transactionAnswer({ offerType: 3 }))
    expect((await code.getTransactionInfo('2000000000000002')).offerType).toBe(3)
  })

  it('is read as no offer when it is not a whole number, and the rest of the answer is kept', async () => {
    for (const offerType of ['1', 0, 1.5, -1, true, {}]) {
      const { api } = await client(() =>
        transactionAnswer({ offerType } as unknown as Parameters<typeof testTransactionPayload>[0]),
      )
      const transaction = await api.getTransactionInfo('2000000000000002')
      expect(transaction.offerType, JSON.stringify(offerType)).toBeNull()
      expect(transaction.originalTransactionId).toBe('2000000000000001')
    }
  })
})
