// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAccessStatus, personOfCopy, readStatus } from './accessApi'
import { noteAccountHere, openPageFor } from './accountHere'

beforeEach(() => localStorage.clear())

describe('reading the status answer', () => {
  it('takes one with no `via` as the old address’s: the account is the address, whatever else it says', () => {
    const sent = { status: 'allowed', email: 'owner@example.com', isOwner: true, pendingCount: 2 } as const
    const read = { ...sent, via: 'access', account: 'owner@example.com', mayWrite: true, isNew: false }
    expect(readStatus(sent)).toEqual(read)
    const odd = { ...sent, account: 'u1', entitlement: { entitled: false }, isNew: true }
    expect(readStatus(odd)).toMatchObject({ account: 'owner@example.com', mayWrite: true, isNew: false })
  })

  it.each([null, 'relay-x7@example.com'])('keeps the account and the address apart, with an address of %s', (email) => {
    expect(readStatus({ status: 'allowed', via: 'session', account: 'u1041', email })).toMatchObject({
      via: 'session',
      account: 'u1041',
      email,
    })
  })

  it.each([undefined, ''])('never falls back on the address for an account of %s', (account) => {
    const sent = {
      status: 'allowed',
      via: 'session',
      email: 'a@example.com',
      ...(account === '' ? { account } : {}),
    } as const
    expect(() => readStatus(sent)).toThrow("Can't reach the server")
  })
})

describe('whether the account may write, on the app’s own sign-in', () => {
  const answer = (entitlement: unknown) =>
    readStatus({ status: 'allowed', via: 'session', account: 'u1041', email: null, entitlement } as Parameters<
      typeof readStatus
    >[0]).mayWrite

  it('takes a plain yes and nothing else', () => {
    expect(answer({ state: 'free', entitled: true })).toBe(true)
    for (const other of [{ entitled: false }, { entitled: 'true' }, { entitled: 1 }, {}, null, undefined])
      expect(answer(other)).toBe(false)
  })
})

describe('the person a saved copy names', () => {
  it('has an address to show only when the account is one', () => {
    expect(personOfCopy('owner@example.com').email).toBe('owner@example.com')
    expect(personOfCopy('u1041').email).toBeNull()
  })

  it('came in by the check this browser last came in by', () => {
    expect(personOfCopy('owner@example.com').via).toBe('access')
    noteAccountHere('owner@example.com')
    expect(personOfCopy('owner@example.com').via).toBe('session')
  })
})

describe('asking who is signed in', () => {
  const asked = vi.fn(() => Promise.resolve(Response.json({ status: 'allowed', email: 'owner@example.com' })))
  beforeEach(() => {
    asked.mockClear()
    vi.stubGlobal('fetch', asked)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is the same request as ever at the old address', async () => {
    await fetchAccessStatus()
    expect(asked).toHaveBeenCalledWith('/api/access/status', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      redirect: 'manual',
    })
  })

  it('says so when nobody is there, and a page that has changed hands may ask that too', async () => {
    noteAccountHere('u1041')
    openPageFor('u1042')
    await fetchAccessStatus(true)
    expect(asked).toHaveBeenCalledWith('/api/access/status?unattended', expect.objectContaining({ cache: 'no-store' }))
    openPageFor(null)
  })

  it.each(['u1041', ''])(
    'waits for no other tab’s question on the app’s own sign-in, with a note of "%s"',
    async (note) => {
      noteAccountHere(note)
      await fetchAccessStatus()
      expect(asked).toHaveBeenCalledWith('/api/access/status', expect.objectContaining({ cache: 'no-store' }))
    },
  )
})
