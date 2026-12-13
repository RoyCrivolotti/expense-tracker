import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEVICE_MARK_MAX_AGE_SECONDS,
  deviceMarkCookie,
  deviceMarkName,
  deviceMarkFor,
  readDeviceMark,
} from './deviceMark'
import { sameBytes } from './sameBytes'

// Made at run time: a secret scanner reads a literal key-shaped string as a live secret.
const KEY = ['mark', 'key', 'for', 'tests'].join('-')

const request = (
  host: string,
  cookie: string,
) => new Request(`https://${host}/api/auth/start`, { headers: { cookie } })

describe('the device mark', () => {
  it('is named with __Host- when deployed and plainly on a local development host', () => {
    expect(deviceMarkName('keel.example')).toBe('__Host-keel_seen')
    for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(deviceMarkName(host)).toBe('keel_seen')
  })

  it('is set HttpOnly and SameSite=Lax for 400 days, Secure except on a local development host', () => {
    expect(DEVICE_MARK_MAX_AGE_SECONDS).toBe(400 * 24 * 60 * 60)
    expect(deviceMarkCookie('keel.example', 'm')).toBe(
      `__Host-keel_seen=m; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_MARK_MAX_AGE_SECONDS}`,
    )
    expect(deviceMarkCookie('localhost', 'm')).toBe(
      `keel_seen=m; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_MARK_MAX_AGE_SECONDS}`,
    )
  })

  it('is the same for one person every time, and different for another person or another key', async () => {
    const mark = await deviceMarkFor(KEY, 7)
    expect(await deviceMarkFor(KEY, 7)).toBe(mark)
    expect(await deviceMarkFor(KEY, 8)).not.toBe(mark)
    expect(await deviceMarkFor(['another', 'key'].join('-'), 7)).not.toBe(mark)
    expect(mark).toMatch(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/)
  })

  it('is read under the name for its host only, among other cookies', async () => {
    const mark = await deviceMarkFor(KEY, 7)
    expect(await readDeviceMark(request('keel.example', `a=1; __Host-keel_seen=${mark}; b=2`), KEY)).toBe(mark)
    expect(await readDeviceMark(request('localhost', `keel_seen=${mark}`), KEY)).toBe(mark)
    expect(await readDeviceMark(request('keel.example', `keel_seen=${mark}`), KEY)).toBeNull()
    expect(await readDeviceMark(request('keel.example', 'a=1'), KEY)).toBeNull()
  })
})

describe('sameBytes', () => {
  afterEach(() => {
    delete (crypto.subtle as { timingSafeEqual?: unknown }).timingSafeEqual
  })

  const cases: Array<[number[], number[], boolean]> = [
    [[1, 2, 3], [1, 2, 3], true],
    [[1, 2, 3], [1, 2, 4], false],
    [[9, 2, 3], [1, 2, 3], false],
    [[1, 2], [1, 2, 3], false],
    [[], [], true],
  ]

  it('gives the same answers with the runtime’s timingSafeEqual and without it', () => {
    const answers = () => cases.map(([a, b]) => sameBytes(Uint8Array.from(a), Uint8Array.from(b)))
    const without = answers()
    const native = vi.fn((a: ArrayBufferView, b: ArrayBufferView) => {
      const [x, y] = [new Uint8Array(a.buffer), new Uint8Array(b.buffer)]
      return x.every((byte, i) => byte === y[i])
    })
    ;(crypto.subtle as { timingSafeEqual?: unknown }).timingSafeEqual = native
    expect(answers()).toEqual(without)
    expect(without).toEqual(cases.map(([, , equal]) => equal))
    // Never called with two lengths: the runtime's own throws on that.
    expect(native).toHaveBeenCalledTimes(cases.filter(([a, b]) => a.length === b.length).length)
  })
})
