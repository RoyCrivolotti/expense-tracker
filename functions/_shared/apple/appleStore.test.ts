import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEST_APPLE, TEST_NOW, testAppleKey } from '#functions/_shared/testing/appleTesting.ts'
import { APPLE_HOSTS } from './appleClient'
import { appleStoreApi, appleStoreSettings } from './appleStore'
import type { AppleEnv } from './appleStore'
import { AppleApiError } from './appleStoreApi'
import { FakeAppleStoreApi } from './fakeAppleStoreApi'

const LOCAL = ['http://localhost:8788/api/store/apple/transactions', 'http://127.0.0.1/x', 'http://[::1]:8788/x']
const DEPLOYED = [
  'https://keel.example.test/api/store/apple/transactions',
  'https://localhost.example.test/x',
  'https://staging.keel.example.test/x',
  'http://127.0.0.2/x',
]

async function fullEnv(extra: Partial<AppleEnv> = {}): Promise<AppleEnv> {
  const { pem } = await testAppleKey()
  return {
    APPLE_IAP_KEY_ID: TEST_APPLE.keyId,
    APPLE_IAP_ISSUER_ID: TEST_APPLE.issuerId,
    APPLE_IAP_PRIVATE_KEY: pem,
    APPLE_BUNDLE_ID: TEST_APPLE.bundleId,
    APPLE_PRODUCT_IDS: TEST_APPLE.productIds.join(','),
    APPLE_ACCEPT_SANDBOX: '1',
    ...extra,
  }
}

/** A fetch that records where it was sent and answers Apple's "not found", so a real client shows itself. */
function recordingFetch() {
  const urls: string[] = []
  const fetcher = ((input: string) => {
    urls.push(input)
    return Promise.resolve(new Response(JSON.stringify({ errorCode: 4040010 }), { status: 404 }))
  }) as unknown as typeof fetch
  return { urls, fetcher }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('apple store: breaking cases', () => {
  it.each(DEPLOYED)('APPLE_API=fake on %s builds the real client, never the fake', async (url) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { urls, fetcher } = recordingFetch()
    const api = await appleStoreApi(await fullEnv({ APPLE_API: 'fake' }), new Request(url), {
      fetch: fetcher,
      now: () => TEST_NOW,
      log: () => {},
    })
    expect(api).not.toBeNull()
    expect(api).not.toBeInstanceOf(FakeAppleStoreApi)
    await expect(api?.getTransactionInfo('2000000000000001')).rejects.toBeInstanceOf(AppleApiError)
    expect(urls.map((u) => new URL(u).origin)).toEqual([APPLE_HOSTS.Production, APPLE_HOSTS.Sandbox])
  })

  it('a caller with no request (a scheduled run) can only get the real client', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { urls, fetcher } = recordingFetch()
    const api = await appleStoreApi(await fullEnv({ APPLE_API: 'fake' }), null, {
      fetch: fetcher,
      now: () => TEST_NOW,
      log: () => {},
    })
    expect(api).not.toBeInstanceOf(FakeAppleStoreApi)
    await expect(api?.getTransactionInfo('2000000000000001')).rejects.toBeInstanceOf(AppleApiError)
    expect(urls).toHaveLength(2)
    // Without the key settings a scheduled run gets nothing at all, still not the fake.
    const keyless = await appleStoreApi(
      { APPLE_API: 'fake', APPLE_BUNDLE_ID: TEST_APPLE.bundleId, APPLE_PRODUCT_IDS: 'test_monthly' },
      null,
    )
    expect(keyless).toBeNull()
  })

  it.each(DEPLOYED)('the fake itself refuses to be built for a request to %s', (url) => {
    expect(
      () => new FakeAppleStoreApi(new Request(url), { bundleId: 'b', productIds: ['p'], now: () => TEST_NOW }),
    ).toThrow(/local development host/)
  })

  it('every setting unset means the store is off, with no error and nothing logged', async () => {
    const printed = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(appleStoreSettings({})).toBeNull()
    expect(await appleStoreApi({}, new Request(DEPLOYED[0] as string))).toBeNull()
    expect(await appleStoreApi({}, null)).toBeNull()
    expect(await appleStoreApi({ APPLE_API: 'fake' }, new Request(LOCAL[0] as string))).toBeNull()
    expect(printed).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })
})

describe('apple store: settings', () => {
  it('reads the settings, trimming them and ignoring empty product ids', () => {
    expect(
      appleStoreSettings({
        APPLE_BUNDLE_ID: ` ${TEST_APPLE.bundleId} `,
        APPLE_PRODUCT_IDS: ' test_monthly, ,test_yearly ',
        APPLE_APP_APPLE_ID: ' 1000000001 ',
        APPLE_ACCEPT_SANDBOX: '1',
      }),
    ).toEqual({
      bundleId: TEST_APPLE.bundleId,
      productIds: ['test_monthly', 'test_yearly'],
      appAppleId: 1000000001,
      acceptSandbox: true,
    })
  })

  it.each([
    [{}, false, null],
    [{ APPLE_ACCEPT_SANDBOX: '0' }, false, null],
    [{ APPLE_ACCEPT_SANDBOX: 'true' }, false, null],
    [{ APPLE_APP_APPLE_ID: 'abc' }, false, null],
    [{ APPLE_APP_APPLE_ID: '-5' }, false, null],
  ] as const)(
    'only "1" accepts the sandbox, and only a positive whole number is an app id: %o',
    (extra, sandbox, id) => {
      const settings = appleStoreSettings({ APPLE_BUNDLE_ID: 'b', APPLE_PRODUCT_IDS: 'p', ...extra })
      expect(settings?.acceptSandbox).toBe(sandbox)
      expect(settings?.appAppleId).toBe(id)
    },
  )

  it.each([
    ['APPLE_BUNDLE_ID', ' '],
    ['APPLE_PRODUCT_IDS', ' , '],
    ['APPLE_BUNDLE_ID', null],
    ['APPLE_PRODUCT_IDS', null],
  ] as const)('a store missing its app or products is off: %s %o', async (name, value) => {
    const withMissing = (env: AppleEnv): AppleEnv => {
      const copy = { ...env }
      if (value === null) delete copy[name]
      else copy[name] = value
      return copy
    }
    expect(appleStoreSettings(withMissing({ APPLE_BUNDLE_ID: 'b', APPLE_PRODUCT_IDS: 'p' }))).toBeNull()
    expect(await appleStoreApi(withMissing(await fullEnv()), null)).toBeNull()
  })

  it.each(['APPLE_IAP_KEY_ID', 'APPLE_IAP_ISSUER_ID', 'APPLE_IAP_PRIVATE_KEY'] as const)(
    'with %s unset the store is off, and the log names it',
    async (name) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(await appleStoreApi(await fullEnv({ [name]: '' }), null)).toBeNull()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(name))
    },
  )

  it('a key that is not a key turns the store off, and the log does not repeat it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const secret = ['not', 'a', 'usable', 'key', 'value'].join('-')
    expect(await appleStoreApi(await fullEnv({ APPLE_IAP_PRIVATE_KEY: secret }), null)).toBeNull()
    expect(error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error.mock.calls)).not.toContain(secret)
  })

  it('each warning is said once per isolate, and none holds any part of the key', async () => {
    vi.resetModules()
    const fresh = await import('./appleStore')
    const printed: unknown[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => printed.push(args))
    }
    const key = await testAppleKey()
    // The same key cut short, so it is refused after being read.
    const broken = key.pem.slice(0, key.pem.length - 60)
    const deployed = new Request(DEPLOYED[0] as string)
    const deps = { fetch: recordingFetch().fetcher, now: () => TEST_NOW, log: () => {} }
    for (let i = 0; i < 3; i += 1) {
      await fresh.appleStoreApi(await fullEnv({ APPLE_API: 'fake', APPLE_IAP_PRIVATE_KEY: broken }), deployed, deps)
      await fresh.appleStoreApi(await fullEnv({ APPLE_API: 'fake', APPLE_IAP_KEY_ID: '' }), deployed, deps)
    }
    expect(printed).toHaveLength(3)
    const everything = JSON.stringify(printed)
    for (let at = 0; at + 16 <= key.body.length; at += 1) expect(everything).not.toContain(key.body.slice(at, at + 16))
  })

  it('builds the real client with the global fetch when none is given', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const api = await appleStoreApi(await fullEnv(), new Request(LOCAL[0] as string))
    await expect(api?.getTransactionInfo('2000000000000001')).rejects.toBeInstanceOf(AppleApiError)
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('apple store: settings reach the client', () => {
  it('with APPLE_ACCEPT_SANDBOX off the real client never asks the sandbox', async () => {
    const { urls, fetcher } = recordingFetch()
    const api = await appleStoreApi(await fullEnv({ APPLE_ACCEPT_SANDBOX: '0' }), null, {
      fetch: fetcher,
      now: () => TEST_NOW,
      log: () => {},
    })
    await expect(api?.getTransactionInfo('2000000000000001')).rejects.toMatchObject({ kind: 'not_found' })
    expect(urls.map((u) => new URL(u).origin)).toEqual([APPLE_HOSTS.Production])
  })

  it('a production answer naming another app id than APPLE_APP_APPLE_ID is a mismatch', async () => {
    const answer = JSON.stringify({ environment: 'Production', bundleId: TEST_APPLE.bundleId, appAppleId: 7, data: [] })
    const api = await appleStoreApi(await fullEnv({ APPLE_APP_APPLE_ID: '1000000001' }), null, {
      fetch: () => Promise.resolve(new Response(answer)),
      now: () => TEST_NOW,
      log: () => {},
    })
    await expect(api?.getAllSubscriptionStatuses('2000000000000001')).rejects.toMatchObject({ kind: 'mismatch' })
  })
})

describe('apple store: the fake on a local development host', () => {
  it.each(LOCAL)('APPLE_API=fake on %s builds the fake, which needs no key', async (url) => {
    const api = await appleStoreApi(
      { APPLE_API: ' fake ', APPLE_BUNDLE_ID: TEST_APPLE.bundleId, APPLE_PRODUCT_IDS: 'test_monthly' },
      new Request(url),
      { now: () => TEST_NOW },
    )
    expect(api).toBeInstanceOf(FakeAppleStoreApi)
  })

  it('answers any digit-string id as an active production purchase, tagged as the route says', async () => {
    const api = (await appleStoreApi(
      { APPLE_API: 'fake', APPLE_BUNDLE_ID: TEST_APPLE.bundleId, APPLE_PRODUCT_IDS: 'test_monthly,test_yearly' },
      new Request(LOCAL[0] as string),
      { now: () => TEST_NOW },
    )) as FakeAppleStoreApi
    api.inventedPurchaseTag = '00000000-0000-4000-8000-000000000001'
    const transaction = await api.getTransactionInfo('7')
    expect(transaction).toMatchObject({
      transactionId: '7',
      originalTransactionId: '7',
      bundleId: TEST_APPLE.bundleId,
      productId: 'test_monthly',
      environment: 'Production',
      inAppOwnershipType: 'PURCHASED',
      appAccountToken: '00000000-0000-4000-8000-000000000001',
      purchaseDate: TEST_NOW,
    })
    const statuses = await api.getAllSubscriptionStatuses('7')
    expect(statuses.groups[0]?.lastTransactions[0]?.status).toBe(1)
    await expect(api.getTransactionInfo('7', { environment: 'Sandbox' })).rejects.toMatchObject({ kind: 'not_found' })
  })
})
