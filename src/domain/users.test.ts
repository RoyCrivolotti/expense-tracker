import { describe, expect, it } from 'vitest'
import { hasStartedLedger, isCarriedOver, ownerOf, userKeyOf, type User } from './users'

function user(overrides: Partial<User> = {}): User {
  return {
    id: 7,
    legacyOwner: null,
    email: null,
    freeReason: null,
    notEntitledSince: null,
    welcomedAt: null,
    freeMonthBeganAt: null,
    createdAt: '2027-01-02 03:04:05',
    ...overrides,
  }
}

/** The row a key names, as far as `ownerOf` can tell. */
function rowFor(key: ReturnType<typeof userKeyOf>): User {
  return 'id' in key ? user({ id: key.id }) : user({ id: 1, legacyOwner: key.legacyOwner })
}

const ADDRESSES = ['owner@example.com', 'u12@example.com', 'u1@x', '@', 'U12@example.com', 'first.last+tag@example.com']

describe('ownerOf and userKeyOf', () => {
  it('names a new person by number and a carried-over one by the address their ledger is keyed by', () => {
    expect(ownerOf(user({ id: 42 }))).toBe('u42')
    expect(ownerOf(user({ id: 42, legacyOwner: 'owner@example.com' }))).toBe('owner@example.com')
  })

  it('are inverses for the numbered form', () => {
    for (const id of [1, 9, 10, 42, 1_000_000, Number.MAX_SAFE_INTEGER]) {
      const owner = ownerOf(user({ id }))
      expect(userKeyOf(owner)).toEqual({ id })
      expect(ownerOf(rowFor(userKeyOf(owner)))).toBe(owner)
    }
  })

  it('are inverses for the carried-over form', () => {
    for (const address of ADDRESSES) {
      const owner = ownerOf(user({ legacyOwner: address }))
      expect(userKeyOf(owner)).toEqual({ legacyOwner: address })
      expect(ownerOf(rowFor(userKeyOf(owner)))).toBe(owner)
    }
  })

  it('never reads an address as a number', () => {
    for (const address of ADDRESSES) expect(userKeyOf(address)).toEqual({ legacyOwner: address })
  })

  it('reads only the exact numbered form as a number', () => {
    // Anything else is looked up as an address, which no carried-over row can have, so it finds nobody.
    for (const text of ['u0', 'u01', 'u', 'u1 ', ' u1', 'u1a', 'U1', 'u-1', 'u1.5', 'xu1', 'u1\nu2']) {
      expect(userKeyOf(text)).toEqual({ legacyOwner: text })
    }
  })

  it('keeps the round trip for a number too large to hold exactly', () => {
    const owner = `u${'9'.repeat(20)}`
    expect(ownerOf(rowFor(userKeyOf(owner)))).toBe(owner)
  })
})

describe('isCarriedOver', () => {
  it('is true only for a row with the address of a carried-over ledger', () => {
    expect(isCarriedOver(user({ legacyOwner: 'owner@example.com' }))).toBe(true)
    expect(isCarriedOver(user())).toBe(false)
    expect(isCarriedOver(user({ freeReason: 'founding', welcomedAt: '2027-01-02 03:04:05' }))).toBe(false)
  })
})

describe('hasStartedLedger', () => {
  it('is true once a new person has started a ledger, and not before', () => {
    expect(hasStartedLedger(user())).toBe(false)
    expect(hasStartedLedger(user({ welcomedAt: '2027-01-02 03:04:05' }))).toBe(true)
  })

  it('is true for a carried-over row whose start was recorded', () => {
    expect(hasStartedLedger(user({ legacyOwner: 'owner@example.com', welcomedAt: '2027-01-02 03:04:05' }))).toBe(true)
  })

  it('is true for a carried-over row whose start was never recorded', () => {
    // A database seeded by a wrong migration must still read as started: a carried-over ledger exists by definition.
    expect(hasStartedLedger(user({ legacyOwner: 'owner@example.com', welcomedAt: null }))).toBe(true)
  })
})
