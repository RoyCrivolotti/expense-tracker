import { describe, expect, it } from 'vitest'
import { REQUEST_KEY_HEADER, readRequestKey, newRequestKey } from './requestKey'

const read = (key?: string) => readRequestKey(new Headers(key === undefined ? {} : { [REQUEST_KEY_HEADER]: key }))

describe('the key of a request', () => {
  it.each(['sixteen-letters-', 'A'.repeat(64), '0123456789abcdef'])('takes %j', (key) => expect(read(key)).toBe(key))

  it('tells a request with none from one whose key is not one', () => {
    expect(read()).toBeUndefined()
    for (const key of ['', 'short', 'a'.repeat(65), 'sixteen letters!', 'with:colon:in:the:key'])
      expect(read(key)).toBeNull()
  })
})

it('makes keys the server takes, a new one each time', () => {
  const keys = Array.from({ length: 50 }, newRequestKey)
  expect(new Set(keys).size).toBe(50)
  for (const key of keys) expect(readRequestKey(new Headers({ [REQUEST_KEY_HEADER]: key }))).toBe(key)
})
