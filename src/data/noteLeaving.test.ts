// @vitest-environment jsdom
/**
 * The note as it is written, in both places. The breaking cases are a copy that is left to open when the note could not
 * be written, and an answer to one tab that takes back what another has asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeIndexedDb, type FakeIndexedDb } from '#src/testing/fakeIndexedDb.ts'
import { noteAccountHere, noteSignInOver } from './accountHere'
import { LEAVING_KEY, STILL_LEAVING_MS, isLeaving, leftAs } from './leaving'
import { LEFT_KEY, forgetLeft, isJustLeaving, mayHaveLeft, recallLeaving } from './leftBeside'
import { DROP_WAIT_MS, noteLeaving } from './noteLeaving'
import { asked, withStore } from './offlineCache'

const AT = 1_800_000_000_000
const COPY = 'ledger:u7'
const NOTE = `${AT} removed u7`
const EARLIER = `${AT - 5000} signed-out u7`

let fake: FakeIndexedDb
const keys = () => [...(fake.stores.get('snapshots')?.keys() ?? [])]
const beside = () => (fake.stores.get('snapshots')?.get(LEFT_KEY) as { note: string } | undefined)?.note ?? null
const here = () => localStorage.getItem(LEAVING_KEY)

beforeEach(async () => {
  localStorage.clear()
  noteAccountHere('u7')
  fake = installFakeIndexedDb()
  await withStore('readwrite', (store) => asked(store.put({ key: COPY })))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fake.uninstall()
})

/** What a browser does whose storage for the site is full: what is there can be read and removed. */
const fillStorage = () =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

describe('before the request is sent', () => {
  it.each([
    ['the account here', 'u7', 'u7', NOTE, NOTE],
    ['somebody who is no longer the one here', 'u8', 'u7', null, null],
    ['somebody in a browser that keeps no account', null, 'u7', null, NOTE],
  ])('is written in both places for %s', async (_, account, leaving, noted, kept) => {
    noteAccountHere(account)
    await noteLeaving(leaving, 'removed', AT)
    await fake.settled()
    expect([here(), beside()]).toEqual([noted, kept])
  })

  it('does not wait for the store when it is written in the browser', async () => {
    fake.hangOpen()
    await noteLeaving('u7', 'removed', AT)
    expect(here()).toBe(NOTE)
  })

  it('with the storage full, the copy has gone by the time the request may be sent, and the note is beside it', async () => {
    fillStorage()
    await noteLeaving('u7', 'removed', AT)
    expect(keys()).not.toContain(COPY)
    await fake.settled()
    expect(beside()).toBe(NOTE)
  })

  it('with the copy’s store too full for the note as well, the copy goes all the same', async () => {
    fillStorage()
    fake.failNext('put')
    await noteLeaving('u7', 'removed', AT)
    await fake.settled()
    expect(keys()).toEqual([])
  })

  it('with the storage full and the copy’s store stuck, the request is held for a limited time', async () => {
    vi.useFakeTimers()
    fillStorage()
    fake.hangOpen()
    const sent = vi.fn()
    void noteLeaving('u7', 'removed', AT).then(sent)
    await vi.advanceTimersByTimeAsync(DROP_WAIT_MS - 1)
    expect(sent).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(sent).toHaveBeenCalled()
  })
})

describe('once the server has said that nothing was ended', () => {
  const before = async (note: string) => {
    localStorage.setItem(LEAVING_KEY, note)
    await withStore('readwrite', (store) => asked(store.put({ key: LEFT_KEY, note })))
  }
  it.each([
    ['nothing, when nobody had asked before', () => Promise.resolve(), null],
    ['the note of a tab that had asked and was closed', () => before(EARLIER), EARLIER],
  ])('puts back %s', async (_, first, left) => {
    await first()
    const stayed = await noteLeaving('u7', 'removed', AT)
    stayed()
    await fake.settled()
    expect([here(), beside()]).toEqual([left, left])
    expect(keys()).toContain(COPY)
  })

  it('leaves the note of a tab that has asked since', async () => {
    const stayed = await noteLeaving('u7', 'removed', AT)
    await noteLeaving('u7', 'signed-out', AT + 1)
    stayed()
    await fake.settled()
    const since = `${AT + 1} signed-out u7`
    expect([here(), beside()]).toEqual([since, since])
  })

  it('writes nothing back once everything has been dropped', async () => {
    await before(EARLIER)
    const stayed = await noteLeaving('u7', 'removed', AT)
    await fake.settled()
    localStorage.removeItem(LEAVING_KEY)
    await withStore('readwrite', (store) => asked(store.delete(LEFT_KEY)))
    stayed()
    await fake.settled()
    expect([here(), beside()]).toEqual([null, null])
  })
})

describe('the note beside the copy, in a browser that has lost its own', () => {
  it.each([
    ['says that they left', 'u7', 'u7', NOTE, true],
    ['and so when it has lost whose session it had', null, 'u7', NOTE, true],
    ['says nothing of somebody else', 'u8', 'u8', NOTE, false],
    ['says nothing when there is none', 'u7', 'u7', '', false],
  ])('%s', (_, account, asking, kept, left) => {
    noteAccountHere(account)
    expect(mayHaveLeft(asking, kept)).toBe(left)
    recallLeaving(kept)
    expect([isLeaving(asking), leftAs(AT) !== null]).toEqual([left, left])
  })

  it('does not take the place of a newer one', () => {
    localStorage.setItem(LEAVING_KEY, NOTE)
    recallLeaving(EARLIER)
    expect(here()).toBe(NOTE)
  })

  it.each([
    ['stays while the server may still be at it', STILL_LEAVING_MS - 1, NOTE],
    ['goes after that', STILL_LEAVING_MS, null],
  ])('%s, once the first has been settled', async (_, later, left) => {
    await noteLeaving('u7', 'removed', AT)
    await forgetLeft(AT + later)
    expect(beside()).toBe(left)
    expect(keys()).toContain(COPY)
  })

  it('stays when the store cannot be written, and nothing throws', async () => {
    await noteLeaving('u7', 'removed', AT)
    await fake.settled()
    fake.failNext('delete')
    await forgetLeft(AT + STILL_LEAVING_MS)
    expect(beside()).toBe(NOTE)
  })

  it('no longer counts once somebody has signed in', () => {
    noteSignInOver(true)
    const kept = `${Date.now() - 1000} signed-out u7`
    recallLeaving(kept)
    expect([mayHaveLeft('u7', kept), isJustLeaving('u7', kept), here()]).toEqual([false, false, null])
  })

  it.each([
    ['at once', 0, true],
    ['just before the server has had its time', STILL_LEAVING_MS - 1, true],
    ['after that', STILL_LEAVING_MS, false],
    ['by a clock set back since', -STILL_LEAVING_MS, false],
  ])('keeps rows the server sends from being saved: %s', (_, later, just) => {
    expect(isJustLeaving('u7', NOTE, AT + later)).toBe(just)
  })
})
