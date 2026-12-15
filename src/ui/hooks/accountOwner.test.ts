import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CAPTURE_SETUP_KEY, OWNER_KEYS, forgetEveryonesSettings, forgetUnownedSettings, ownerKey } from './accountOwner'

describe('ownerKey', () => {
  it('names the person, and is the bare key when no one is signed in', () => {
    expect(ownerKey(OWNER_KEYS.stopped, 'u1041')).toBe('expense:stopped-recurring:u1041')
    expect(ownerKey(OWNER_KEYS.stopped, undefined)).toBe('expense:stopped-recurring')
    expect(ownerKey(OWNER_KEYS.stopped, '')).toBe('expense:stopped-recurring')
  })
})

describe('forgetUnownedSettings', () => {
  beforeEach(() => localStorage.clear())

  it('removes what is kept under the keys that name no one, and nothing else', () => {
    for (const key of Object.values(OWNER_KEYS)) localStorage.setItem(key, 'x')
    localStorage.setItem(`${OWNER_KEYS.stopped}:alice@example.com`, '{}')
    localStorage.setItem('exp-theme', 'dark')

    forgetUnownedSettings()

    for (const key of Object.values(OWNER_KEYS)) expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem(`${OWNER_KEYS.stopped}:alice@example.com`)).toBe('{}')
    expect(localStorage.getItem('exp-theme')).toBe('dark')
  })

  it('does not fail when the browser refuses to remove', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => forgetUnownedSettings()).not.toThrow()
    vi.restoreAllMocks()
  })
})

describe('forgetEveryonesSettings', () => {
  beforeEach(() => localStorage.clear())

  it('removes every per-person setting, whoever it is for, and leaves the device’s own', () => {
    for (const key of [...Object.values(OWNER_KEYS), CAPTURE_SETUP_KEY] as const) {
      for (const owner of ['u1041', 'owner@example.com', undefined]) localStorage.setItem(ownerKey(key, owner), 'x')
    }
    localStorage.setItem('exp-theme', 'dark')
    // A key that only begins alike is not one of them.
    localStorage.setItem('expense:stopped-recurring-note', 'x')

    forgetEveryonesSettings()

    expect(Object.keys(localStorage).sort()).toEqual(['exp-theme', 'expense:stopped-recurring-note'])
  })

  it('does not fail when the browser refuses to remove', () => {
    localStorage.setItem(OWNER_KEYS.stopped, 'x')
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => forgetEveryonesSettings()).not.toThrow()
    vi.restoreAllMocks()
  })
})
