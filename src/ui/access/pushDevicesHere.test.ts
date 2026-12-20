/** What a browser says of its push devices when it finishes a sign-in: which, that it has none, or nothing at all. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OWNER_KEYS, ownerKey } from '../hooks/accountOwner'
import { pushDevicesHere } from './pushDevicesHere'

const keyOf = (owner: string) => ownerKey(OWNER_KEYS.pushDevice, owner)

function workerWith(registration: unknown): void {
  const getRegistration = vi.fn(() => registration)
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration } })
}
const holding = (held: unknown) =>
  workerWith(Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(held) } }))

beforeEach(() => localStorage.clear())
afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('a browser that remembers a device', () => {
  it('names it, without asking what it is subscribed to', async () => {
    const id = crypto.randomUUID()
    localStorage.setItem(keyOf('u7'), id)
    workerWith(new Promise(() => undefined))
    expect(await pushDevicesHere()).toEqual([id])
  })

  it('names those of everyone who used it, and nothing that is no id or is kept for something else', async () => {
    const [anas, bens] = [crypto.randomUUID(), crypto.randomUUID()]
    localStorage.setItem(keyOf('u7'), anas)
    localStorage.setItem(keyOf('owner@example.com'), bens)
    localStorage.setItem(keyOf('u8'), 'not an id')
    localStorage.setItem(`${OWNER_KEYS.pushDevice}-other`, crypto.randomUUID())
    localStorage.setItem(ownerKey(OWNER_KEYS.stopped, 'u7'), crypto.randomUUID())
    expect((await pushDevicesHere())?.sort()).toEqual([anas, bens].sort())
  })

  it('names no more than the server takes', async () => {
    for (let i = 0; i < 12; i++) localStorage.setItem(keyOf(`u${i}`), crypto.randomUUID())
    expect(await pushDevicesHere()).toHaveLength(10)
  })
})

describe('a browser that remembers none', () => {
  it.each([
    ['has no service worker', () => undefined],
    ['has no registration', () => workerWith(Promise.resolve(undefined))],
    ['has no push manager, as on an iPhone outside the Home Screen app', () => workerWith(Promise.resolve({}))],
    ['is subscribed to nothing', () => holding(null)],
  ])('and %s says that it has none', async (_what, set) => {
    set()
    expect(await pushDevicesHere()).toEqual([])
  })

  it.each([
    ['holds a subscription all the same', () => holding({})],
    ['will not say', () => workerWith(Promise.reject(new Error('no')))],
  ])('and %s says nothing, so the server goes by the cookie', async (_what, set) => {
    set()
    expect(await pushDevicesHere()).toBeUndefined()
  })

  it('and does not answer says nothing, after a second', async () => {
    vi.useFakeTimers()
    workerWith(new Promise(() => undefined))
    const said = vi.fn()
    void pushDevicesHere().then(said)
    await vi.advanceTimersByTimeAsync(999)
    expect(said).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(said).toHaveBeenCalledWith(undefined)
  })
})

it('says nothing when the browser refuses its storage', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('refused')
  })
  localStorage.setItem(keyOf('u7'), crypto.randomUUID())
  expect(await pushDevicesHere()).toBeUndefined()
})
