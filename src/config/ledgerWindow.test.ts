import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdsAsWindow } from '../domain/ledger'
import { LEDGER_WINDOW_KEY, currentWindowPolicy, readLedgerWindow, windowOf } from './ledgerWindow'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

const read = (
  search: string,
  stored: Record<string, string> = {},
  checking = true,
) => {
  const storage = memoryStorage(stored)
  return { months: readLedgerWindow({ checking, search, storage }), storage }
}

describe('readLedgerWindow', () => {
  it('asks for no window unless the address or the tab asked for one', () => {
    expect(read('').months).toBeNull()
    expect(read('?tab=analytics').months).toBeNull()
  })

  it('takes the length from the address, and keeps it for the rest of the session', () => {
    const { months, storage } = read('?window=3')
    expect(months).toBe(3)
    expect(storage.data.get(LEDGER_WINDOW_KEY)).toBe('3')
    expect(readLedgerWindow({ checking: true, search: '', storage })).toBe(3)
    expect(readLedgerWindow({ checking: true, search: '?window=13', storage })).toBe(13)
    expect(storage.data.get(LEDGER_WINDOW_KEY)).toBe('13')
  })

  it('forgets what was kept when the address says off', () => {
    const { months, storage } = read('?window=off', { [LEDGER_WINDOW_KEY]: '6' })
    expect(months).toBeNull()
    expect(storage.data.has(LEDGER_WINDOW_KEY)).toBe(false)
  })

  it.each(['0', '-1', '3.5', 'abc', '1000', '', '06'])(
    'ignores %j in the address and keeps what was kept',
    (value) => {
      const { months, storage } = read(`?window=${value}`, { [LEDGER_WINDOW_KEY]: '6' })
      expect(months).toBe(6)
      expect(storage.data.get(LEDGER_WINDOW_KEY)).toBe('6')
    },
  )

  it('ignores a kept value that is not a length', () => {
    expect(read('', { [LEDGER_WINDOW_KEY]: 'nonsense' }).months).toBeNull()
  })

  it('does nothing in a build that does not honour it: no window, and nothing kept or forgotten', () => {
    const asked = read('?window=3', {}, false)
    expect(asked.months).toBeNull()
    expect(asked.storage.data.size).toBe(0)
    const kept = read('', { [LEDGER_WINDOW_KEY]: '3' }, false)
    expect(kept.months).toBeNull()
    const off = read('?window=off', { [LEDGER_WINDOW_KEY]: '3' }, false)
    expect(off.storage.data.get(LEDGER_WINDOW_KEY)).toBe('3')
  })

  it('keeps only what the address said when storage refuses', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    const refusing = { getItem: blocked, setItem: blocked, removeItem: blocked }
    expect(readLedgerWindow({ checking: true, search: '?window=4', storage: refusing })).toBe(4)
    expect(readLedgerWindow({ checking: true, search: '', storage: refusing })).toBeNull()
    expect(readLedgerWindow({ checking: true, search: '?window=off', storage: refusing })).toBeNull()
    expect(readLedgerWindow({ checking: true, search: '?window=4', storage: null })).toBe(4)
  })
})

describe('windowOf', () => {
  it('holds every ledger as a window of that length, an empty one included', () => {
    const policy = windowOf(3)
    expect(policy.dataMonths).toBe(3)
    for (const rows of [0, 1, 500, 1_000_000]) expect(holdsAsWindow(rows, policy), String(rows)).toBe(true)
  })
})

describe('currentWindowPolicy', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    window.sessionStorage.removeItem(LEDGER_WINDOW_KEY)
    window.history.replaceState(null, '', '/')
  })

  it('reads this tab in a development build', () => {
    window.history.replaceState(null, '', '/?window=6')
    expect(currentWindowPolicy()).toEqual(windowOf(6))
    window.history.replaceState(null, '', '/')
    expect(currentWindowPolicy()).toEqual(windowOf(6))
  })

  it('reads this tab in a staging build', () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('MODE', 'staging')
    window.history.replaceState(null, '', '/?window=3')
    expect(currentWindowPolicy()).toEqual(windowOf(3))
  })

  it('does nothing in a production build, whatever the address says or the tab kept', () => {
    window.sessionStorage.setItem(LEDGER_WINDOW_KEY, '3')
    vi.stubEnv('DEV', false)
    vi.stubEnv('PROD', true)
    vi.stubEnv('MODE', 'production')
    window.history.replaceState(null, '', '/?window=5')
    expect(currentWindowPolicy()).toBeUndefined()
    expect(window.sessionStorage.getItem(LEDGER_WINDOW_KEY)).toBe('3')
  })
})
