import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { noteAccountHere } from '#src/data/accountHere.ts'
import { withStore } from '#src/data/offlineCache.ts'
import { type FakeIndexedDb, installFakeIndexedDb } from '#src/testing/fakeIndexedDb.ts'
import { OWNER_KEYS, ownerKey } from '../hooks/accountOwner'
import { forgetPerson } from './forgetPerson'

let idb: FakeIndexedDb
const clearAppBadge = vi.fn().mockResolvedValue(undefined)
const [anas, bens] = [ownerKey(OWNER_KEYS.stopped, 'u1041'), ownerKey(OWNER_KEYS.stopped, 'u1042')]

beforeEach(() => {
  idb = installFakeIndexedDb()
  clearAppBadge.mockClear()
  Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: clearAppBadge })
  localStorage.setItem(anas, '{}')
  localStorage.setItem(bens, '{}')
})
afterEach(() => {
  idb.uninstall()
  localStorage.clear()
  Reflect.deleteProperty(navigator, 'clearAppBadge')
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

/** The browser's push subscription, as its worker's registration gives it. */
function subscribed() {
  const held = { unsubscribe: vi.fn().mockResolvedValue(true) }
  const getRegistration = vi.fn().mockResolvedValue({ pushManager: { getSubscription: () => Promise.resolve(held) } })
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration } })
  return held
}

const copies = () => [...(idb.stores.get('snapshots')?.keys() ?? [])]
async function keep(owner: string) {
  await withStore('readwrite', (store) => Promise.resolve(void store.put({ key: `ledger:${owner}`, owner })))
  await idb.settled()
  expect(copies()).toEqual([`ledger:${owner}`])
}

it('takes everyone’s copy, settings and the icon’s number once nobody is signed in', async () => {
  await keep('u1041')
  noteAccountHere('')
  await forgetPerson()
  expect(copies()).toEqual([])
  expect(localStorage.getItem(anas)).toBeNull()
  expect(localStorage.getItem(bens)).toBeNull()
  expect(clearAppBadge).toHaveBeenCalledTimes(1)
})

it('leaves what is the next person’s, when it loads only after they have signed in', async () => {
  await keep('u1042')
  noteAccountHere('u1042')
  await forgetPerson()
  expect(copies()).toEqual(['ledger:u1042'])
  expect(localStorage.getItem(anas)).toBeNull()
  expect(localStorage.getItem(bens)).toBe('{}')
  expect(clearAppBadge).not.toHaveBeenCalled()
})

it('deletes nothing at the old address, where nobody is noted at all', async () => {
  await keep('u1041')
  const held = subscribed()
  noteAccountHere(null)
  await forgetPerson()
  expect(copies()).toEqual(['ledger:u1041'])
  expect(localStorage.getItem(anas)).toBe('{}')
  expect(localStorage.getItem(bens)).toBe('{}')
  expect(clearAppBadge).not.toHaveBeenCalled()
  expect(held.unsubscribe).not.toHaveBeenCalled()
})

it('ends the push subscription in the browser, which the server cannot be asked to once the session has run out', async () => {
  const held = subscribed()
  noteAccountHere('')
  await forgetPerson()
  expect(held.unsubscribe).toHaveBeenCalledOnce()
})

it('and leaves the next person’s, even when they sign in while it is looked up', async () => {
  const held = subscribed()
  noteAccountHere('')
  const forgetting = forgetPerson()
  noteAccountHere('u1042')
  await forgetting
  expect(held.unsubscribe).not.toHaveBeenCalled()
})
