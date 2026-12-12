// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIdp, type Idp } from '../testing/accessIdp'
import { createKeySetCache } from './keySetCache'

const SET_A = 'https://a.example/keys'
const SET_B = 'https://b.example/keys'

let one: Idp
let sameIdElsewhere: Idp
let rotated: Idp
let clock: number

/** Serves a key-set document per URL, counts the requests to each, and can make one fail. */
function keySets(initial: Record<string, Idp[]>) {
  const served = new Map(Object.entries(initial))
  const failing = new Map<string, number>()
  const calls = new Map<string, number>()
  const fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const idps = served.get(url)
    if (!idps) return new Response('not found', { status: 404 })
    calls.set(url, (calls.get(url) ?? 0) + 1)
    const keys = (await Promise.all(idps.map((idp) => idp.certs()))).flatMap((doc) => doc.keys)
    // A failing endpoint still sends keys in its body, so a client that reads a body without its status is caught.
    return new Response(JSON.stringify({ keys }), { status: failing.get(url) ?? 200 })
  }) as typeof globalThis.fetch
  return {
    fetch,
    calls: (url: string) => calls.get(url) ?? 0,
    serve: (
      url: string,
      idps: Idp[],
    ) => served.set(url, idps),
    fail: (
      url: string,
      status: number,
    ) => failing.set(url, status),
  }
}

beforeAll(async () => {
  one = await createIdp('key-1')
  sameIdElsewhere = await createIdp('key-1')
  rotated = await createIdp('key-2')
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  clock = 1_000_000
})

afterEach(() => {
  vi.restoreAllMocks()
})

const signedBy = async (idp: Idp) => {
  const data = new TextEncoder().encode('payload')
  return { data, signature: await crypto.subtle.sign('RSASSA-PKCS1-v1_5', idp.keyPair.privateKey, data) }
}
const verifies = async (
  key: CryptoKey | null,
  idp: Idp,
) => {
  if (!key) return false
  const { data, signature } = await signedBy(idp)
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data)
}

describe('two key sets in one cache', () => {
  it('never answer for each other, even for the same key id', async () => {
    const sets = keySets({ [SET_A]: [one], [SET_B]: [sameIdElsewhere] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })

    const fromA = await keyFor(SET_A, 'key-1')
    const fromB = await keyFor(SET_B, 'key-1')

    expect(await verifies(fromA, one)).toBe(true)
    expect(await verifies(fromA, sameIdElsewhere)).toBe(false)
    expect(await verifies(fromB, sameIdElsewhere)).toBe(true)
    expect(await verifies(fromB, one)).toBe(false)
    expect(sets.calls(SET_A)).toBe(1)
    expect(sets.calls(SET_B)).toBe(1)
  })

  it('never answer for each other when both are fetched at once', async () => {
    const sets = keySets({ [SET_A]: [one], [SET_B]: [sameIdElsewhere] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })

    const [fromA, fromB] = await Promise.all([keyFor(SET_A, 'key-1'), keyFor(SET_B, 'key-1')])

    expect(await verifies(fromA, one)).toBe(true)
    expect(await verifies(fromB, sameIdElsewhere)).toBe(true)
  })

  it('do not lend a set’s keys to one that cannot be fetched', async () => {
    const sets = keySets({ [SET_A]: [one] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })
    await keyFor(SET_A, 'key-1')

    await expect(keyFor(SET_B, 'key-1')).rejects.toMatchObject({ status: 503 })
  })
})

describe('a key id the set does not hold', () => {
  it('fetches the set again at most once a minute', async () => {
    const sets = keySets({ [SET_A]: [one] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })
    await keyFor(SET_A, 'key-1')
    sets.serve(SET_A, [one, rotated])

    clock += 59_000
    expect(await keyFor(SET_A, 'key-2')).toBeNull()
    expect(sets.calls(SET_A)).toBe(1)

    clock += 2_000
    expect(await verifies(await keyFor(SET_A, 'key-2'), rotated)).toBe(true)
    expect(sets.calls(SET_A)).toBe(2)

    expect(await keyFor(SET_A, 'key-3')).toBeNull()
    expect(sets.calls(SET_A)).toBe(2)
  })
})

describe('a fetch that fails', () => {
  it('keeps the keys already held, and takes none from the failed answer', async () => {
    const sets = keySets({ [SET_A]: [one] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })
    await keyFor(SET_A, 'key-1')
    sets.serve(SET_A, [one, rotated])
    sets.fail(SET_A, 500)

    clock += 60 * 60 * 1000 + 1

    expect(await verifies(await keyFor(SET_A, 'key-1'), one)).toBe(true)
    expect(await keyFor(SET_A, 'key-2')).toBeNull()
    expect(sets.calls(SET_A)).toBe(3)
  })

  it('with no keys held is a 503, not a key and not a way in', async () => {
    const sets = keySets({ [SET_A]: [one] })
    sets.fail(SET_A, 502)
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })

    await expect(keyFor(SET_A, 'key-1')).rejects.toMatchObject({
      status: 503,
      message: 'Cannot check the sign-in right now',
    })
  })

  it('is logged under the label it was given', async () => {
    const sets = keySets({ [SET_A]: [one] })
    sets.fail(SET_A, 500)
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test: the keys could not be had' })

    await keyFor(SET_A, 'key-1').catch(() => undefined)

    expect(console.error).toHaveBeenCalledWith('test: the keys could not be had', expect.any(Error))
  })
})

describe('clear', () => {
  it('forgets every set, so the next request fetches again', async () => {
    const sets = keySets({ [SET_A]: [one] })
    const keyFor = createKeySetCache({ fetch: sets.fetch, now: () => clock, logAs: 'test' })
    await keyFor(SET_A, 'key-1')

    keyFor.clear()
    await keyFor(SET_A, 'key-1')

    expect(sets.calls(SET_A)).toBe(2)
  })
})
