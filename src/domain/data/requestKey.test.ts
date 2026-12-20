import { afterEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_KEY_HEADER, newRequestKey, readRequestKey } from './requestKey'

afterEach(() => vi.unstubAllGlobals())

const read = (key?: string) => readRequestKey(new Headers(key === undefined ? {} : { [REQUEST_KEY_HEADER]: key }))

describe('the key of a request', () => {
  it('is a new one each time, and one the server takes', () => {
    const keys = Array.from({ length: 50 }, newRequestKey)
    expect(new Set(keys).size).toBe(50)
    for (const key of keys) expect(read(key)).toBe(key)
  })

  it('is made on a page served over plain http, which has no randomUUID', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    expect(newRequestKey()).toMatch(/^[0-9a-f]{32}$/)
  })

  it('tells a request with none from one whose key is not one', () => {
    expect(read()).toBeUndefined()
    for (const key of ['', 'short', 'a'.repeat(65), 'sixteen letters!', 'ab cd ef gh ij kl'])
      expect(read(key)).toBeNull()
  })
})
