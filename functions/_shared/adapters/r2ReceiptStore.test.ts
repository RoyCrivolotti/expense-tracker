import { describe, expect, it, vi } from 'vitest'
import { createR2ReceiptStore } from './r2ReceiptStore'

function bucketSpy() {
  const calls: string[][] = []
  const bucket = {
    delete: vi.fn((keys: string[]) => {
      calls.push(keys)
      return Promise.resolve()
    }),
  } as unknown as R2Bucket
  return { bucket, calls }
}

describe('createR2ReceiptStore.keysUnder', () => {
  it('reads every page, and asks for the prefix on each', async () => {
    const pages = [
      { objects: [{ key: 'u7/1/a' }, { key: 'u7/1/b' }], truncated: true, cursor: 'next' },
      { objects: [{ key: 'u7/2/c' }], truncated: false },
    ]
    const list = vi.fn(() => Promise.resolve(pages[list.mock.calls.length - 1]))

    const keys = await createR2ReceiptStore({ list } as unknown as R2Bucket).keysUnder('u7/')

    expect(keys).toEqual(['u7/1/a', 'u7/1/b', 'u7/2/c'])
    expect(list.mock.calls).toEqual([[{ prefix: 'u7/' }], [{ prefix: 'u7/', cursor: 'next' }]])
  })
})

describe('createR2ReceiptStore.owners', () => {
  it('reads every page, and gives each owner once without the slash', async () => {
    const pages = [
      { objects: [], delimitedPrefixes: ['u7/', 'u70/'], truncated: true, cursor: 'next' },
      { objects: [{ key: 'unfiled.jpg' }], delimitedPrefixes: ['ursula@example.com/'], truncated: false },
    ]
    const list = vi.fn(() => Promise.resolve(pages[list.mock.calls.length - 1]))

    const owners = await createR2ReceiptStore({ list } as unknown as R2Bucket).owners('u')

    expect(owners).toEqual(['u7', 'u70', 'ursula@example.com'])
    expect(list.mock.calls).toEqual([
      [{ prefix: 'u', delimiter: '/' }],
      [{ prefix: 'u', delimiter: '/', cursor: 'next' }],
    ])
  })
})

describe('createR2ReceiptStore.deleteMany', () => {
  it('does not call R2 for an empty key list', async () => {
    const { bucket, calls } = bucketSpy()

    await createR2ReceiptStore(bucket).deleteMany([])

    expect(calls).toEqual([])
  })

  it('sends a short list in one call', async () => {
    const { bucket, calls } = bucketSpy()

    await createR2ReceiptStore(bucket).deleteMany(['a', 'b', 'c'])

    expect(calls).toEqual([['a', 'b', 'c']])
  })

  it('chunks past R2 1000-key limit rather than losing the whole call', async () => {
    const { bucket, calls } = bucketSpy()
    const keys = Array.from({ length: 2001 }, (_, i) => `k${i}`)

    await createR2ReceiptStore(bucket).deleteMany(keys)

    // R2 rejects the *entire* call over 1000 keys, and the owner-wide revoke sweep
    // swallows errors — unchunked, a heavy user's receipts would silently survive.
    expect(calls.map((c) => c.length)).toEqual([1000, 1000, 1])
    expect(calls.flat()).toEqual(keys)
  })
})
