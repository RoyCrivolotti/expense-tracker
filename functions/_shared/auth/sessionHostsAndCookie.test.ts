import { describe, expect, it, vi } from 'vitest'
import { isSessionHost, sessionHosts } from './sessionHosts'
import {
  SESSION_MAX_AGE_SECONDS,
  clearedSessionCookie,
  readSessionToken,
  sessionCookie,
  sessionCookieName,
} from './sessionCookie'
import { storedTimeMs } from '../storedTime'

/** A token-shaped value built at run time: 43 characters of the base64url alphabet. */
const TOKEN = 'abc-_XYZ'.repeat(6).slice(0, 43)

describe('isSessionHost', () => {
  it('is false for every host when SESSION_HOSTS is unset, empty or only commas', () => {
    for (const value of [undefined, '', ' ', ',, ,']) {
      const env = value === undefined ? {} : { SESSION_HOSTS: value }
      expect(sessionHosts(env).size).toBe(0)
      expect(isSessionHost(env, 'keel.example')).toBe(false)
    }
  })

  it('matches listed names exactly, whatever their case or spacing in the setting', () => {
    const env = { SESSION_HOSTS: ' Keel.Example , other.example ' }

    expect(isSessionHost(env, 'keel.example')).toBe(true)
    expect(isSessionHost(env, 'KEEL.EXAMPLE')).toBe(true)
    expect(isSessionHost(env, 'other.example')).toBe(true)
  })

  it('never matches a name that only contains, starts or ends with a listed one', () => {
    const env = { SESSION_HOSTS: 'keel.example' }

    for (const host of ['keel.example.evil.test', 'evil.keel.example', 'xkeel.example', 'keel.example.', 'keel', '']) {
      expect(isSessionHost(env, host), host).toBe(false)
    }
  })
})

describe('a SESSION_HOSTS entry that is not a bare hostname', () => {
  it('is ignored, and one line says how many were, naming none', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const bad = ['https://keel.example', 'keel.example:443', 'keel.example.', 'keel.example/app', 'ke el.example']
    const env = { SESSION_HOSTS: ['keel.example', ...bad, '[::1]'].join(',') }

    expect([...sessionHosts(env)]).toEqual(['keel.example', '[::1]'])
    expect(isSessionHost(env, 'keel.example')).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toBe('session hosts: 5 SESSION_HOSTS entries are not a bare hostname and ignored')
    expect(line).not.toMatch(/keel|example|https|443/)
    warn.mockRestore()
  })

  it('says so once for the same setting, again for a different one, and never for a clean one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    sessionHosts({ SESSION_HOSTS: 'keel.example' })
    sessionHosts({ SESSION_HOSTS: 'keel.example:1' })
    sessionHosts({ SESSION_HOSTS: 'keel.example:1' })
    sessionHosts({ SESSION_HOSTS: 'other.example:1' })

    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      'session hosts: 1 SESSION_HOSTS entry is not a bare hostname and ignored',
      'session hosts: 1 SESSION_HOSTS entry is not a bare hostname and ignored',
    ])
    warn.mockRestore()
  })
})

describe('the session cookie', () => {
  const request = (
    host: string,
    cookie: string,
  ) => new Request(`https://${host}/api/expenses/reference`, { headers: { cookie } })

  it('is named with __Host- when deployed and plainly on a local development host', () => {
    expect(sessionCookieName('keel.example')).toBe('__Host-keel_session')
    for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(sessionCookieName(host)).toBe('keel_session')
  })

  it('is set Secure, HttpOnly, SameSite=Lax, for longer than the year a session may last, with no Domain', () => {
    const value = sessionCookie('keel.example', TOKEN)

    expect(value).toBe(
      `__Host-keel_session=${TOKEN}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    )
    expect(SESSION_MAX_AGE_SECONDS).toBe(34_560_000)
    expect(value).not.toMatch(/Domain/i)
    expect(clearedSessionCookie('keel.example')).toBe(
      '__Host-keel_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    )
    expect(sessionCookie('localhost', TOKEN)).not.toContain('Secure')
  })

  it('is read by its name for the host, among other cookies', () => {
    expect(readSessionToken(request('keel.example', `a=1; __Host-keel_session=${TOKEN}; b=2`))).toBe(TOKEN)
    expect(readSessionToken(request('localhost', `keel_session=${TOKEN}`))).toBe(TOKEN)
  })

  it('is not read under the plain name on a deployed host, where a sibling site could set it', () => {
    expect(readSessionToken(request('keel.example', `keel_session=${TOKEN}`))).toBeNull()
  })

  it('is refused unless it is exactly 43 base64url characters', () => {
    for (const value of [
      '',
      TOKEN.slice(1),
      `${TOKEN}A`,
      `${TOKEN.slice(1)}=`,
      `${TOKEN.slice(1)}+`,
      `${TOKEN.slice(1)}/`,
    ]) {
      expect(readSessionToken(request('keel.example', `__Host-keel_session=${value}`)), value).toBeNull()
    }
    expect(readSessionToken(new Request('https://keel.example/'))).toBeNull()
  })
})

describe('storedTimeMs', () => {
  it('reads both stored formats as UTC and refuses anything else', () => {
    expect(storedTimeMs('2027-03-01 09:00:00')).toBe(Date.UTC(2027, 2, 1, 9))
    expect(storedTimeMs('2027-03-01T09:00:00.000Z')).toBe(Date.UTC(2027, 2, 1, 9))
    for (const value of ['soon', '', null, undefined]) expect(storedTimeMs(value)).toBeNaN()
  })
})
